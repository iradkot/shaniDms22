import {createNativeChatSearch} from '../src/platform/native/ai/nativeChatSearch';
import {configureShaniLlmProxyRuntime} from '../src/services/llm/shaniLlmProxy';

const openAiModel = 'gpt-5.5';

afterEach(() => configureShaniLlmProxyRuntime(null));

it('only sends public keywords using the active Firebase account when AI is enabled', async () => {
  const result = {
    text: 'Research [1]',
    sources: [{title: 'Source', url: 'https://example.org/study'}],
  };
  const fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        ...result,
        version: 1,
        provider: 'openai',
        model: 'gpt-6.3-astra',
      }),
  });
  configureShaniLlmProxyRuntime({
    baseUrl: 'https://backend.example.test',
    getFirebaseIdToken: async () => 'firebase-id-token',
    fetch,
  });
  const signal = new AbortController().signal;
  const query = 'סוכרת סוג 1 מחקר חיישן';
  await expect(
    createNativeChatSearch({enabled: false, openAiModel})(query, signal),
  ).rejects.toThrow();
  const search = createNativeChatSearch({enabled: true, openAiModel});
  await expect(search('glucose 233', signal)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  const onModel = jest.fn();
  await expect(search(query, signal, onModel)).resolves.toEqual(result);
  expect(onModel).toHaveBeenCalledWith('gpt-6.3-astra');
  const [path, init] = fetch.mock.calls[0];
  expect(path).toBe('https://backend.example.test/v1/llm/search');
  expect(JSON.parse(init.body)).toEqual({
    version: 1,
    provider: 'openai',
    model: 'gpt-6.3-astra',
    query,
  });
  expect(init.headers.Authorization).toBe('Bearer firebase-id-token');
});

it('does not bill a different user if the account changes before search', async () => {
  const fetch = jest.fn();
  configureShaniLlmProxyRuntime({
    baseUrl: 'https://backend.example.test',
    getFirebaseIdToken: async () => 'firebase-id-token',
    getCurrentUserId: () => 'new-account',
    fetch,
  });
  const search = createNativeChatSearch(
    {enabled: true, openAiModel},
    'original-account',
  );
  await expect(
    search('CGM study', new AbortController().signal),
  ).rejects.toMatchObject({
    code: 'account_changed',
  });
  expect(fetch).not.toHaveBeenCalled();
});
