import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import https from 'node:https';
import test from 'node:test';
import {ApiContractError} from './contracts';
import {
  decodePublicJsonRequest,
  readPublicJson,
} from './chatPublicJsonUpstream';

const url = 'https://weather.example/api/current.json';
const publicAddress = {address: '1.1.1.1', family: 4};
const resolve = async () => [publicAddress];
const response = (body: string, statusCode = 200, headers = {}) =>
  Object.assign(Readable.from([body]), {
    statusCode,
    headers: {'content-type': 'application/json; charset=UTF-8', ...headers},
  });

test('only accepts one fixed clean HTTPS URL and no extra request fields', () => {
  assert.equal(decodePublicJsonRequest({version: 1, url}), url);
  for (const input of [
    null,
    {version: 2, url},
    {version: 1, url, headers: {}},
    {version: 1, url, method: 'POST'},
    {version: 1, url: url + '?token=sensitive'},
  ]) {
    assert.throws(() => decodePublicJsonRequest(input), ApiContractError);
  }
});

test('checks all DNS records before any connection, including rebinding mixtures', async () => {
  let attempts = 0;
  for (const address of [
    '127.0.0.1',
    '10.0.0.1',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    'fd00::2',
    '2001:db8::1',
    '2002:c0a8:1::',
    '::ffff:192.168.0.1',
    '64:ff9b::7f00:1',
  ]) {
    await assert.rejects(
      readPublicJson(
        url,
        async () => [
          publicAddress,
          {address, family: address.includes(':') ? 6 : 4},
        ],
        async () => {
          attempts++;
          return response('{}');
        },
      ),
      /unavailable/,
    );
  }
  assert.equal(attempts, 0);
});

test('passes a pinned public address to HTTPS, returns bounded public data only', async () => {
  let lookups = 0;
  const result = await readPublicJson(
    url,
    async host => {
      lookups++;
      assert.equal(host, 'weather.example');
      return [publicAddress];
    },
    async (target, address) => {
      assert.equal(target.toString(), url);
      assert.deepEqual(address, publicAddress);
      return response(
        JSON.stringify({
          date: '2026-12-13',
          temperature: 28,
          token: 'private',
          headers: {Authorization: 'private'},
          userId: 123,
          patient: {name: 'private'},
          wind: [3, 2, 1],
          nested: {value: 'private@example.org'},
        }),
      );
    },
  );
  assert.equal(lookups, 1);
  assert.deepEqual(result, {
    data: {
      date: '2026-12-13',
      temperature: 28,
      wind: [3, 2, 1],
      nested: {value: null},
    },
    partial: true,
  });
});

test('rejects redirects, large responses, compressed data, non-JSON and incomplete bodies', async () => {
  for (const item of [
    response('{}', 302, {location: 'https://other.example/'}),
    response('[]', 200, {'content-length': '5000000'}),
    response(JSON.stringify(['x'.repeat(60_000)])),
    response('{}', 200, {'content-type': 'text/html'}),
    response('{}', 200, {'content-encoding': 'gzip'}),
    response('not a JSON response'),
    response('null'),
    response('{"a":'),
  ]) {
    await assert.rejects(
      readPublicJson(url, resolve, async () => item),
      /unavailable/,
    );
    assert.equal(item.destroyed, true);
  }
});

test('strips transport errors and limits the depth, breadth and combined size of returned data', async () => {
  await assert.rejects(
    readPublicJson(url, resolve, async () => {
      throw new Error('private API response');
    }),
    (error: unknown) =>
      error instanceof ApiContractError &&
      error.status === 502 &&
      !error.message.includes('private'),
  );
  const result = await readPublicJson(url, resolve, async () =>
    response(
      JSON.stringify({
        a: {b: {c: {d: {e: {f: 'too deep'}}}}},
        samples: Array.from({length: 120}, () => ({
          value: 'high cloud '.repeat(16),
        })),
      }),
    ),
  );
  assert.equal(result.partial, true);
  assert.ok(!JSON.stringify(result).includes('too deep'));
  assert.ok(JSON.stringify(result).length < 6500);
});

test('pins the validated address for the real HTTPS transport without forwarding credentials', async context => {
  const reply = response('{"wind":2}');
  let pinned: string | undefined;
  context.mock.method(
    https,
    'get',
    (
      target: URL,
      options: https.RequestOptions,
      done: (reply: Readable) => void,
    ) => {
      assert.equal(target.toString(), url);
      assert.equal(options.agent, false);
      assert.equal(options.family, 4);
      assert.deepEqual(options.headers, {
        Accept: 'application/json',
        'Accept-Encoding': 'identity',
      });
      assert.equal(options.auth, undefined);
      options.lookup?.('weather.example', {}, (error, address) => {
        assert.equal(error, null);
        pinned = String(address);
      });
      done(reply);
      return reply;
    },
  );
  assert.deepEqual(await readPublicJson(url, resolve), {
    data: {wind: 2},
    partial: false,
  });
  assert.equal(pinned, publicAddress.address);
});

test('the deadline covers slow DNS and a late answer cannot trigger a request', async context => {
  context.mock.timers.enable({apis: ['setTimeout']});
  let finish!: () => void;
  let connected = false;
  const pending = readPublicJson(
    url,
    () =>
      new Promise(done => {
        finish = () => done([publicAddress]);
      }),
    async () => {
      connected = true;
      return response('{}');
    },
  );
  context.mock.timers.tick(8_001);
  await assert.rejects(pending, /unavailable/);
  finish();
  await Promise.resolve();
  assert.equal(connected, false);
});
