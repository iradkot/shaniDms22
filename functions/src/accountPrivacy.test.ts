import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createShaniApiHandler,
  FixedWindowApiRateLimiter,
  type ApiResponse,
  type ShaniApiDependencies,
} from './api';
import {
  decodeAccountConsent,
  PRIVACY_POLICY_VERSION,
  type AccountPrivacyRepository,
} from './accountPrivacy';
class Response implements ApiResponse {
  code = 200;
  value: unknown;
  status(code: number) {
    this.code = code;
    return this;
  }
  setHeader() {}
  json(value: unknown) {
    this.value = value;
  }
  end() {}
}
const fixture = (overrides: Partial<ShaniApiDependencies> = {}) => {
  let consent = false;
  let ai = false;
  let deleting = false;
  let authTime = 1000;
  let authorizedReceipt = false;
  const calls: string[] = [];
  const privacy: AccountPrivacyRepository = {
    readConsent: async () =>
      consent
        ? {
            policyVersion: PRIVACY_POLICY_VERSION,
            cloudSync: true,
            aiProcessing: ai,
            updatedAtMs: 1,
          }
        : null,
    writeConsent: async (_uid, value) => {
      consent = value.cloudSync;
      ai = value.aiProcessing;
    },
    isDeleting: async () => deleting,
    issueDeletionReceipt: async uid => {
      calls.push(`receipt:${uid}`);
      return 'a'.repeat(64);
    },
    deleteAccount: async (uid, receipt) => {
      assert.equal(uid, 'owner-A');
      assert.equal(receipt, 'a'.repeat(64));
      deleting = true;
      authorizedReceipt = true;
      calls.push('delete');
    },
    finishDeletion: async receipt => {
      assert.equal(receipt, 'a'.repeat(64));
      if (!authorizedReceipt) {
        throw new Error('unissued');
      }
      calls.push('finish');
    },
  };
  const dependencies = {
    privacy,
    auth: {verify: async () => ({uid: 'owner-A', authTimeSeconds: authTime})},
    vault: {
      get: async () => 'secret',
      has: async () => true,
      put: async () => {},
      remove: async () => {},
    },
    nightscoutVault: {
      get: async () => null,
      has: async () => false,
      put: async () => {},
      remove: async () => {},
    },
    nightscoutUpstream: {
      validateCredential: async () => {},
      range: async () => [],
    },
    upstream: {
      validateCredential: async () => ({valid: true}),
      testConnection: async () => {},
      chat: async () => {
        calls.push('chat');
        return 'response';
      },
      search: async () => {
        calls.push('search');
        return {text: 'response', sources: []};
      },
      analyzeMealImage: async () => 'response',
    },
    allowedModels: new Set(['test-model']),
    allowedOrigins: new Set<string>(),
    now: () => 1_000_000,
    ...overrides,
  } satisfies ShaniApiDependencies;
  const handler = createShaniApiHandler(dependencies);
  const request = async (
    path: string,
    body?: unknown,
    authenticated = true,
  ) => {
    const response = new Response();
    await handler(
      {
        method: body === undefined ? 'GET' : 'POST',
        path,
        body,
        headers: authenticated
          ? {Authorization: `Bearer ${'t'.repeat(30)}`}
          : {},
      },
      response,
    );
    return response;
  };
  return {
    request,
    calls,
    grant: () => {
      consent = true;
      ai = true;
    },
    oldAuth: () => {
      authTime = 1;
    },
    privacy,
  };
};
test('strict consent decoder rejects implied AI consent and obsolete policy', () => {
  assert.throws(() =>
    decodeAccountConsent(
      {version: 1, policyVersion: 'old', cloudSync: true, aiProcessing: true},
      1,
    ),
  );
  assert.throws(() =>
    decodeAccountConsent(
      {
        version: 1,
        policyVersion: PRIVACY_POLICY_VERSION,
        cloudSync: false,
        aiProcessing: true,
      },
      1,
    ),
  );
});
test('missing consent denies health requests before calling provider', async () => {
  const f = fixture();
  const result = await f.request('/v1/llm/chat', {
    version: 1,
    provider: 'openai',
    model: 'test-model',
    messages: [{role: 'user', content: 'private health data'}],
  });
  assert.equal(result.code, 403);
  assert.deepEqual(f.calls, []);
});
test('receipt requires recent authentication before destructive work', async () => {
  const f = fixture();
  f.oldAuth();
  const result = await f.request('/v1/account/delete/receipt', {version: 1});
  assert.equal(result.code, 401);
  assert.deepEqual(f.calls, []);
});
test('deletion requires concrete confirmation and a receipt bound by repository to owner', async () => {
  const f = fixture();
  assert.equal((await f.request('/v1/account/delete', {version: 1})).code, 400);
  assert.equal(
    (await f.request('/v1/account/delete/receipt', {version: 1})).code,
    200,
  );
  assert.equal(
    (
      await f.request('/v1/account/delete', {
        version: 1,
        confirmation: 'DELETE_MY_SHANIDMS_ACCOUNT',
        receipt: 'a'.repeat(64),
      })
    ).code,
    200,
  );
  assert.deepEqual(f.calls, ['receipt:owner-A', 'delete']);
});
test('an authorized receipt resumes deletion without an auth session and returns no owner data', async () => {
  const f = fixture();
  await f.request('/v1/account/delete', {
    version: 1,
    confirmation: 'DELETE_MY_SHANIDMS_ACCOUNT',
    receipt: 'a'.repeat(64),
  });
  const result = await f.request(
    '/v1/account/delete/finish',
    {version: 1, receipt: 'a'.repeat(64)},
    false,
  );
  assert.equal(result.code, 200);
  assert.deepEqual(result.value, {version: 1, deleted: true});
});
test('arbitrary receipts cannot start unauthenticated deletions', async () => {
  const f = fixture();
  const result = await f.request(
    '/v1/account/delete/finish',
    {version: 1, receipt: 'a'.repeat(64)},
    false,
  );
  assert.equal(result.code, 500);
  assert.deepEqual(f.calls, []);
});

test('rotating anonymous receipts cannot bypass the recovery budget', async () => {
  let lookups = 0;
  let nowMs = 1_000;
  const f = fixture({
    rateLimiter: new FixedWindowApiRateLimiter(2, 60_000),
    now: () => nowMs,
  });
  f.privacy.finishDeletion = async () => { lookups += 1; };
  for (let index = 0; index < 100; index += 1) {
    const result = await f.request('/v1/account/delete/finish', {
      version: 1, receipt: index.toString(16).padStart(64, '0'),
    }, false);
    assert.equal(result.code, index < 2 ? 200 : 429);
  }
  assert.equal(lookups, 2);
  nowMs += 60_000;
  assert.equal((await f.request('/v1/account/delete/finish', {
    version: 1, receipt: 'a'.repeat(64),
  }, false)).code, 200);
  assert.equal(lookups, 3);
});

test('public JSON needs authentication and AI consent before and after the anonymous read', async () => {
  const path = '/v1/llm/public-json';
  const body = {version: 1, url: 'https://weather.example/now'};
  const calls: string[] = [];
  let revoke = false;
  const f = fixture({
    publicJson: async url => {
      calls.push(url);
      if (revoke) {
        await f.privacy.writeConsent('owner-A', {
          policyVersion: PRIVACY_POLICY_VERSION, cloudSync: true, aiProcessing: false, updatedAtMs: 2,
        });
      }
      return {data: {temperature: 28}, partial: false};
    },
  });
  assert.equal((await f.request(path, body, false)).code, 401);
  assert.equal((await f.request(path, body)).code, 403);
  f.grant();
  assert.equal((await f.request(path, {...body, token: 'x'})).code, 400);
  assert.equal(calls.length, 0);
  assert.deepEqual((await f.request(path, body)).value, {
    version: 1, data: {temperature: 28}, partial: false,
  });
  assert.deepEqual(calls, [body.url]);
  revoke = true;
  assert.equal((await f.request(path, body)).code, 403);
});
