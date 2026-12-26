import type {AiSettings} from '../../../contexts/AiSettingsContext';
import {searchViaProxy} from '../../../services/llm/shaniLlmProxy';
import type {ChatSearch} from '../../../services/personalChat/search';

export const createNativeChatSearch = (
  {enabled, openAiModel}: Pick<AiSettings, 'enabled' | 'openAiModel'>,
  expectedUserId?: string,
): ChatSearch =>
  enabled
    ? searchViaProxy(openAiModel, expectedUserId)
    : async () => {
        throw new Error('AI unavailable');
      };
