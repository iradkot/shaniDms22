import {
  CHAT_MODEL,
  DEFAULT_OPENAI_MODEL,
  INVESTIGATION_MODEL,
  chatOutputLimit,
} from '../../../functions/src/shared/chatModels';
import {isRecord} from '../../modules/shared/values';

interface ChatModelRejection {
  readonly requested: string;
  readonly reason: 'unsupported_model' | 'provider_model_unavailable';
}

export interface ChatModelFallback extends ChatModelRejection {
  readonly intermediate?: ChatModelRejection;
}

export interface PersonalChatCall {
  readonly phase: 'plan' | 'chat' | 'investigation';
  readonly onModel?: (id: string, fallback?: ChatModelFallback) => void;
}

// Cache only a server allowlist rejection, never an account's provider error.
// At most two entries in memory. No probes, transcripts or persistent state.
const unsupported = new Map<string, {owner: string; until: number}>();
const retryAfterMs = 5 * 60_000;

/** Only the default personal chat route opts in. Preserve custom deployments
 * and fall through exclusively on definitive model rejections. */
export async function withChatModel<T>(
  configured: string,
  call: PersonalChatCall | undefined,
  signal: AbortSignal | undefined,
  owner: string | undefined,
  run: (model: string, maxOutputTokens: number) => Promise<T>,
): Promise<T> {
  const preferred =
    !call || configured !== DEFAULT_OPENAI_MODEL
      ? []
      : call.phase === 'investigation'
      ? [INVESTIGATION_MODEL, CHAT_MODEL]
      : [CHAT_MODEL];

  const rejected: ChatModelRejection[] = [];
  for (const model of [...preferred, configured]) {
    if (signal?.aborted) {
      throw new Error('Chat cancelled');
    }
    const cached = unsupported.get(model);
    if (
      model !== configured &&
      cached &&
      cached.owner === owner &&
      Date.now() < cached.until
    ) {
      rejected.push({requested: model, reason: 'unsupported_model'});
      continue;
    }

    let result: T;
    try {
      result = await run(model, chatOutputLimit(model));
    } catch (error) {
      if (
        model === configured ||
        signal?.aborted ||
        !isRecord(error) ||
        error.status !== 400 ||
        (error.code !== 'unsupported_model' &&
          error.code !== 'provider_model_unavailable')
      ) {
        throw error;
      }
      if (owner && error.code === 'unsupported_model') {
        unsupported.set(model, {owner, until: Date.now() + retryAfterMs});
      }
      rejected.push({requested: model, reason: error.code});
      continue;
    }
    if (!signal?.aborted && /^[a-zA-Z0-9._-]{1,64}$/.test(model)) {
      const [primary, intermediate] = rejected;
      if (primary) {
        call?.onModel?.(model, {
          ...primary,
          ...(intermediate && {intermediate}),
        });
      } else {
        call?.onModel?.(model);
      }
    }
    return result;
  }
  throw new Error('No chat model available');
}
