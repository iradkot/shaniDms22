import {
  clearPrivacySession,
  PRIVACY_POLICY_VERSION,
  registerPrivacySession,
} from '../../src/modules/privacy';
import {createBrowserChatEndpointReader} from '../../src/platform/web/ai/browserChatEndpointReader';
import {createNativeChatEndpointReader} from '../../src/platform/native/ai/nativeChatEndpointReader';
import {nativeAuthenticatedBackendClient} from '../../src/services/backend/nativeAuthenticatedBackendClient';
import {sanitizeChatEndpoints} from '../../src/services/personalChat/external';

jest.mock(
  '../../src/services/backend/nativeAuthenticatedBackendClient',
  () => ({
    nativeAuthenticatedBackendClient: {requestJson: jest.fn()},
  }),
);

const endpoint = {
  id: 'source-a',
  name: 'מזג אוויר',
  url: 'https://weather.example/current',
};
const response = {version: 1, data: {temperature: 22}, partial: false};

beforeEach(() => {
  jest.resetAllMocks();
  registerPrivacySession('owner', {
    policyVersion: PRIVACY_POLICY_VERSION,
    aiProcessing: true,
    cloudSync: true,
    updatedAtMs: 1,
  });
});
afterEach(clearPrivacySession);

it.each([
  'http://weather.example/',
  'https://example.org:444/path',
  'https://example.org/path?x=y',
  'https://user:password@weather.example',
  'https://user@weather.example/',
  'https://weather.example/#token',
  'https://example.org/%2e%2e/private',
  'https://example.org/path/../private',
  'https://example.org/token/abc',
  'https://example.org/key/abcdef',
  'https://example.org/users/a',
  'https://example.org/sk-private',
  'https://example.org/abc123123abcXYZ123456abc123',
  'https://example.org/123456789',
  'https://localhost/',
  'https://host.local/',
  'https://host.internal/',
  'https://127.0.0.1/',
  'https://[::1]/',
  'https://0x7f000001/',
  'https://example.org\\@host.example/',
])('rejects untrusted URLs before making any request (%s)', async url => {
  const requestJson = jest.fn();
  const read = createBrowserChatEndpointReader({requestJson}, 'owner');
  const invalid = {...endpoint, url};
  expect(sanitizeChatEndpoints([invalid])).toEqual([]);
  await expect(read(invalid, new AbortController().signal)).rejects.toThrow();
  expect(requestJson).not.toHaveBeenCalled();
});

it('keeps credentials and obvious identifiers out of the model’s source catalog', () => {
  for (const name of [
    'sk-private',
    'phone 555-010-0123',
    'ID 123456789',
    'person@example.org',
  ]) {
    expect(sanitizeChatEndpoints([{...endpoint, name}])).toEqual([]);
  }
});

it('limits the list, strips unexpected metadata and refuses duplicate IDs, names or URLs', () => {
  const others = Array.from({length: 5}, (_, index) => ({
    id: 'source-' + index,
    name: 'Food ' + index,
    url: 'https://food.example/' + index,
  }));
  expect(
    sanitizeChatEndpoints([
      null,
      {id: '99', name: 'no url'},
      {...endpoint, headers: {token: 'x'}},
      {...others[0], id: endpoint.id},
      {...others[0], name: endpoint.name},
      {...others[0], url: endpoint.url},
      ...others,
    ]),
  ).toEqual([endpoint, ...others.slice(0, 3)]);
});

it('both clients send only the approved URL to the authenticated Shani proxy', async () => {
  const nativeRequest =
    nativeAuthenticatedBackendClient.requestJson as jest.Mock;
  nativeRequest.mockResolvedValue(response);
  const webRequest = jest.fn().mockResolvedValue(response);
  const native = createNativeChatEndpointReader('owner');
  const web = createBrowserChatEndpointReader(
    {requestJson: webRequest},
    'owner',
  );
  const signal = new AbortController().signal;
  for (const read of [native, web]) {
    await expect(read(endpoint, signal)).resolves.toEqual({
      data: response.data,
      partial: false,
    });
  }
  for (const request of [nativeRequest, webRequest]) {
    expect(request).toHaveBeenCalledWith('/v1/llm/public-json', {
      method: 'POST',
      expectedUserId: 'owner',
      timeoutMs: 14_000,
      signal,
      body: {version: 1, url: endpoint.url},
    });
  }
});

it('treats proxy content as untrusted, strips sensitive fields and preserves partial flags', async () => {
  const requestJson = jest
    .fn()
    .mockResolvedValueOnce({
      version: 1,
      data: {
        temperature: 22,
        apiKey: 'x',
        private: 'owner@example.org',
        patientId: 1,
      },
      partial: false,
    })
    .mockResolvedValueOnce({...response, partial: true})
    .mockResolvedValueOnce({data: 'unsafe'});
  const read = createBrowserChatEndpointReader({requestJson}, 'owner');
  const signal = new AbortController().signal;
  await expect(read(endpoint, signal)).resolves.toEqual({
    data: {temperature: 22, private: null},
    partial: true,
  });
  await expect(read(endpoint, signal)).resolves.toEqual({
    data: response.data,
    partial: true,
  });
  await expect(read(endpoint, signal)).rejects.toThrow();
});

it('checks cancellation, identity and privacy revocation before accepting data', async () => {
  const requestJson = jest.fn(async () => {
    clearPrivacySession();
    return response;
  });
  const read = createBrowserChatEndpointReader({requestJson}, 'owner');
  const stale = createBrowserChatEndpointReader({requestJson}, 'someone-else');
  const cancelled = new AbortController();
  cancelled.abort();
  await expect(read(endpoint, cancelled.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  const signal = new AbortController().signal;
  await expect(stale(endpoint, signal)).rejects.toThrow();
  expect(requestJson).not.toHaveBeenCalled();
  await expect(read(endpoint, signal)).rejects.toThrow();
  await expect(read(endpoint, signal)).rejects.toThrow();
  expect(requestJson).toHaveBeenCalledTimes(1);
});
