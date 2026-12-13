import {
  filterPublicJson,
  isPublicSourceLabel,
  publicJsonUrl,
} from '../../../functions/src/shared/chatPublicJson';
import {capturePrivacyAuthorization} from '../../modules/privacy';
import {isRecord} from '../../modules/shared/values';
import {RequestAbortError} from '../../utils/requestAbortScope';

export interface ChatEndpoint {
  readonly id: string;
  readonly name: string;
  readonly url: string;
}
export type ChatEndpointReader = (
  endpoint: ChatEndpoint,
  signal: AbortSignal,
) => Promise<unknown>;
export const MAX_CHAT_ENDPOINTS = 4;

export const sanitizeChatEndpoints = (
  value: unknown,
): readonly ChatEndpoint[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  const endpoints: ChatEndpoint[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,60}$/.test(item.id) ||
      typeof item.name !== 'string'
    ) {
      continue;
    }
    const name = item.name.trim();
    const url = publicJsonUrl(item.url);
    if (
      !url ||
      !isPublicSourceLabel(name) ||
      endpoints.some(
        existing =>
          existing.id === item.id ||
          existing.url === url ||
          existing.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      continue;
    }
    endpoints.push({id: item.id, name, url});
    if (endpoints.length === MAX_CHAT_ENDPOINTS) {
      break;
    }
  }
  return endpoints;
};

interface PublicJsonRequest {
  readonly method: 'POST';
  readonly body: {readonly version: 1; readonly url: string};
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
}

// Use the authenticated backend for DNS pinning, a hard response limit and
// redirect refusal. Native fetch does not reliably honor redirect: 'error'.
export const createChatEndpointReader =
  (
    requestJson: (path: string, request: PublicJsonRequest) => Promise<unknown>,
    expectedUserId?: string,
  ): ChatEndpointReader =>
  async (endpoint, signal) => {
    const approved = sanitizeChatEndpoints([endpoint])[0];
    if (!approved) {
      throw new Error('Invalid public data source');
    }
    if (signal.aborted) {
      throw new RequestAbortError('cancelled');
    }
    const authorize = capturePrivacyAuthorization('ai', expectedUserId);
    const response = await requestJson('/v1/llm/public-json', {
      method: 'POST',
      body: {version: 1, url: approved.url},
      signal,
      timeoutMs: 14_000,
    });
    authorize();
    if (signal.aborted) {
      throw new RequestAbortError('cancelled');
    }
    if (
      !isRecord(response) ||
      response.version !== 1 ||
      typeof response.partial !== 'boolean' ||
      typeof response.data !== 'object' ||
      response.data === null
    ) {
      throw new Error('Invalid public data response');
    }
    const filtered = filterPublicJson(response.data);
    return {data: filtered.data, partial: filtered.partial || response.partial};
  };
