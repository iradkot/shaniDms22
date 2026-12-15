import {
  isPublicCitationUrl,
  publicSearchQuery,
  type PublicSearchResult,
} from '../../../functions/src/shared/publicSearch';
import {type PersonalChatCall, withChatModel} from '../llm/personalChatModels';
import {isRecord} from '../../modules/shared/values';

export {isPublicCitationUrl, publicSearchQuery};
export type ChatSearch = (
  query: string,
  signal: AbortSignal,
  onModel?: PersonalChatCall['onModel'],
) => Promise<PublicSearchResult>;

/** Use the same strict envelope on both platforms. Only the approved query
 * reaches this endpoint. Never forward the chat transcript or a provider key. */
export const createChatSearch =
  (
    configured: string,
    request: (
      path: string,
      body: Record<string, unknown>,
      signal: AbortSignal,
    ) => Promise<unknown>,
    expectedUserId?: string,
  ): ChatSearch =>
  async (input, signal, onModel) => {
    const query = publicSearchQuery(input);
    if (!query || signal.aborted) {
      throw new Error('Public search unavailable');
    }
    return withChatModel(
      configured,
      {phase: 'investigation', ...(onModel ? {onModel} : {})},
      signal,
      expectedUserId,
      async model => {
        const result = await request(
          '/v1/llm/search',
          {version: 1, provider: 'openai', model, query},
          signal,
        );
        if (
          signal.aborted ||
          !isRecord(result) ||
          result.version !== 1 ||
          result.provider !== 'openai' ||
          result.model !== model ||
          typeof result.text !== 'string' ||
          !result.text.trim() ||
          result.text.length > 8000 ||
          !Array.isArray(result.sources) ||
          !result.sources.length ||
          result.sources.length > 6
        ) {
          throw new Error('Invalid search response');
        }
        const sources = result.sources.map(source => {
          if (
            !isRecord(source) ||
            typeof source.title !== 'string' ||
            !source.title.trim() ||
            source.title.length > 200 ||
            !isPublicCitationUrl(source.url)
          ) {
            throw new Error('Invalid search citation');
          }
          return {title: source.title, url: source.url};
        });
        return {text: result.text.trim(), sources};
      },
    );
  };
