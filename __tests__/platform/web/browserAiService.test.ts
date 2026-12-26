import {BrowserAiService} from '../../../src/platform/web/ai/browserAiService';
import {AuthenticatedWebApiClient} from '../../../src/platform/web/api/authenticatedWebApiClient';

describe('browser AI connection', () => {
  afterEach(() => jest.useRealTimers());

  it('does not accept malformed save or remove acknowledgements', async () => {
    const requestJson = jest.fn().mockResolvedValue({version: 1});
    const service = new BrowserAiService({requestJson});
    await expect(service.provision('sk-test-credential')).rejects.toMatchObject(
      {
        code: 'invalid_response',
      },
    );
    await expect(service.remove()).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('normalizes pasted surrounding whitespace before sending the key', async () => {
    const requestJson = jest
      .fn()
      .mockResolvedValue({version: 1, configured: true});
    await new BrowserAiService({requestJson}).provision(
      '  sk-test-credential\n',
    );
    expect(requestJson).toHaveBeenCalledWith('/v1/vault/llm/provision', {
      method: 'POST',
      body: {version: 1, provider: 'openai', credential: 'sk-test-credential'},
    });
  });

  it('tests only the saved key and validates the model acknowledgement', async () => {
    const requestJson = jest.fn().mockResolvedValue({
      version: 1,
      provider: 'openai',
      model: 'gpt-5.5',
      connected: true,
    });
    const service = new BrowserAiService({requestJson});
    await service.testConnection();
    expect(requestJson).toHaveBeenCalledWith('/v1/vault/llm/test', {
      method: 'POST',
      timeoutMs: 85_000,
      body: {version: 1, provider: 'openai', model: 'gpt-5.5'},
    });
    requestJson.mockResolvedValue({
      version: 1,
      provider: 'openai',
      model: 'other',
      connected: true,
    });
    await expect(service.testConnection()).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('lets AI finish after the general 25-second HTTP deadline', async () => {
    jest.useFakeTimers();
    let finish!: (value: unknown) => void;
    const body = new Promise<unknown>(resolve => {
      finish = resolve;
    });
    const request = jest
      .fn()
      .mockResolvedValue({ok: true, status: 200, json: () => body});
    const api = new AuthenticatedWebApiClient({
      baseUrl: 'https://api.example.test',
      auth: {getIdToken: async () => 'firebase-test-token'},
      fetch: request,
    });
    const pending = new BrowserAiService(api).chat([
      {role: 'user', content: 'Hello'},
    ]);
    await Promise.resolve();
    await Promise.resolve();
    jest.advanceTimersByTime(30_000);
    finish({version: 1, content: 'Hello back'});
    await expect(pending).resolves.toBe('Hello back');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('rejects empty image analysis instead of displaying success', async () => {
    const requestJson = jest
      .fn()
      .mockResolvedValue({version: 1, content: '   '});
    await expect(
      new BrowserAiService({requestJson}).analyzeMealImage({
        mimeType: 'image/jpeg',
        base64: 'aW1hZ2U=',
        instruction: 'Describe',
      }),
    ).rejects.toMatchObject({code: 'invalid_response'});
  });
});

describe('public AI search', () => {
  const reply = {
    version: 1,
    provider: 'openai',
    model: 'gpt-6.3-astra',
    text: 'Research [1]',
    sources: [{title: 'Source', url: 'https://example.org/study'}],
  };
  const signal = new AbortController().signal;

  it('sends the public query alone through the AI proxy', async () => {
    const requestJson = jest.fn().mockResolvedValue(reply);
    const {search} = new BrowserAiService({requestJson});
    const query = 'Type 1 diabetes guidelines 2026';
    await expect(search(query, signal)).resolves.toEqual({
      text: reply.text,
      sources: reply.sources,
    });
    expect(requestJson).toHaveBeenCalledWith('/v1/llm/search', {
      method: 'POST',
      timeoutMs: 85_000,
      signal,
      body: {version: 1, provider: 'openai', model: 'gpt-6.3-astra', query},
    });
  });

  it('declines sensitive queries or cancellation before sending', async () => {
    const requestJson = jest.fn();
    const {search} = new BrowserAiService({requestJson});
    for (const query of [
      'my glucose',
      '10 units',
      'טלפון 123456',
      'mail@example.com',
    ]) {
      await expect(search(query, signal)).rejects.toThrow();
    }
    const controller = new AbortController();
    controller.abort();
    await expect(search('diabetes', controller.signal)).rejects.toThrow();
    expect(requestJson).not.toHaveBeenCalled();
  });

  it('rejects responses without safe, attributed links', async () => {
    const requestJson = jest.fn();
    const {search} = new BrowserAiService({requestJson});
    for (const sources of [
      [],
      [{url: 'data:text/plain,payload', title: 'Source'}],
      [{url: 'https://bad:secret@example.org', title: 'Source'}],
      [{url: 'https://127.0.0.1', title: 'Source'}],
      [{url: 'https://example.org', title: ''}],
    ]) {
      requestJson.mockResolvedValueOnce({...reply, sources});
      await expect(search('CGM research', signal)).rejects.toThrow();
    }
    expect(requestJson).toHaveBeenCalledTimes(5);
  });
});

describe('personal chat model routing', () => {
  const messages = [{role: 'user' as const, content: 'test'}];
  const success = (model: string) => ({
    version: 1,
    provider: 'openai',
    model,
    content: 'ok',
  });
  const echo = async (_path: string, {body}: {body: {model: string}}) =>
    success(body.model);

  it('uses Sol for planning and conversation, Astra for investigation and no change elsewhere', async () => {
    const requestJson = jest.fn(echo);
    const service = new BrowserAiService({requestJson});
    const onModel = jest.fn();
    await service.chat(messages);
    for (const phase of ['plan', 'chat', 'investigation'] as const) {
      await service.chat(messages, undefined, 'user', {phase, onModel});
    }
    expect(requestJson.mock.calls.map(([, {body}]) => body.model)).toEqual([
      'gpt-5.5',
      'gpt-6.2-sol',
      'gpt-6.2-sol',
      'gpt-6.3-astra',
    ]);
    expect(onModel.mock.calls.flat()).toEqual([
      'gpt-6.2-sol',
      'gpt-6.2-sol',
      'gpt-6.3-astra',
    ]);
    expect(requestJson.mock.calls[3]?.[1]).toMatchObject({
      expectedUserId: 'user',
      body: {maxOutputTokens: 8192, provider: 'openai', messages},
    });
  });

  it('honours a custom deployment model without silently switching it', async () => {
    const requestJson = jest.fn(echo);
    const service = new BrowserAiService({requestJson}, 'custom-model');
    await service.chat(messages, undefined, 'user', {phase: 'investigation'});
    expect(requestJson.mock.calls[0]?.[1].body.model).toBe('custom-model');
  });

  it('falls back only for an explicit rejection, scoping old server capabilities to the account and time', async () => {
    jest.useFakeTimers();
    try {
      const requestJson = jest.fn(echo).mockRejectedValueOnce({
        status: 400,
        code: 'unsupported_model',
      });
      const service = new BrowserAiService({requestJson});
      const onModel = jest.fn();
      const ask = (owner: string) =>
        service.chat(messages, undefined, owner, {
          phase: 'investigation',
          onModel,
        });
      await ask('userA');
      await ask('userA');
      await ask('userB');
      jest.advanceTimersByTime(300_001);
      await ask('userA');
      expect(requestJson.mock.calls.map(([, {body}]) => body.model)).toEqual([
        'gpt-6.3-astra',
        'gpt-6.2-sol',
        'gpt-6.2-sol',
        'gpt-6.3-astra',
        'gpt-6.3-astra',
      ]);
      const fallback = {
        requested: 'gpt-6.3-astra',
        reason: 'unsupported_model',
      };
      expect(onModel.mock.calls).toEqual([
        ['gpt-6.2-sol', fallback],
        ['gpt-6.2-sol', fallback],
        ['gpt-6.3-astra'],
        ['gpt-6.3-astra'],
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('never caches provider rejection or continues after an ambiguous intermediate failure', async () => {
    const denied = {status: 400, code: 'provider_model_unavailable'};
    const timeout = {status: 504, code: 'upstream_timeout'};
    const requestJson = jest
      .fn(echo)
      .mockRejectedValueOnce(denied)
      .mockRejectedValueOnce(timeout);
    const service = new BrowserAiService({requestJson});
    const onModel = jest.fn();
    const ask = () =>
      service.chat(messages, undefined, 'retry', {
        phase: 'investigation',
        onModel,
      });
    await expect(ask()).rejects.toBe(timeout);
    expect(onModel).not.toHaveBeenCalled();
    await ask();
    expect(requestJson.mock.calls.map(([, {body}]) => body.model)).toEqual([
      'gpt-6.3-astra',
      'gpt-6.2-sol',
      'gpt-6.3-astra',
    ]);
    expect(onModel.mock.calls).toEqual([['gpt-6.3-astra']]);
  });

  it('never reports an unverified model or retries ambiguous, authorization or quota errors', async () => {
    for (const error of [
      {status: 400, code: 'invalid_request'},
      {status: 403, code: 'provider_permission_denied'},
      {status: 429, code: 'provider_quota_exceeded'},
      {status: 503, code: 'provider_model_unavailable'},
      {status: 504, code: 'upstream_timeout'},
      undefined,
    ]) {
      const requestJson = error
        ? jest.fn().mockRejectedValue(error)
        : jest.fn().mockResolvedValue(success('wrong-model'));
      const service = new BrowserAiService({requestJson});
      const onModel = jest.fn();
      await expect(
        service.chat(messages, undefined, 'user', {phase: 'chat', onModel}),
      ).rejects.toBeDefined();
      expect(onModel).not.toHaveBeenCalled();
      expect(requestJson).toHaveBeenCalledTimes(1);
    }
  });

  it('keeps fallback public search isolated and respects cancellation', async () => {
    const onModel = jest.fn();
    const denied = {status: 400, code: 'provider_model_unavailable'};
    const requestJson = jest
      .fn()
      .mockRejectedValueOnce(denied)
      .mockRejectedValueOnce({status: 400, code: 'unsupported_model'})
      .mockResolvedValue({
        ...success('gpt-5.5'),
        text: 'study',
        sources: [{title: 'Study', url: 'https://example.org/study'}],
      });
    const controller = new AbortController();
    const query = 'CGM terminology';
    const service = new BrowserAiService({requestJson});
    await service.searchForAccount('search')(query, controller.signal, onModel);
    expect(onModel).toHaveBeenCalledWith('gpt-5.5', {
      requested: 'gpt-6.3-astra',
      reason: 'provider_model_unavailable',
      intermediate: {requested: 'gpt-6.2-sol', reason: 'unsupported_model'},
    });
    expect(requestJson.mock.calls.map(([, opts]) => opts.body)).toEqual(
      ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-5.5'].map(model => ({
        version: 1,
        provider: 'openai',
        query,
        model,
      })),
    );
    requestJson.mockImplementationOnce(async () => {
      controller.abort();
      throw denied;
    });
    await expect(
      service.chat(messages, controller.signal, 'user', {
        phase: 'investigation',
        onModel,
      }),
    ).rejects.toEqual(denied);
    expect(requestJson).toHaveBeenCalledTimes(4);
    expect(onModel).toHaveBeenCalledTimes(1);
  });
});
