import {
  CHAT_MODEL,
  DEFAULT_OPENAI_MODEL,
  INVESTIGATION_MODEL,
  chatOutputLimit,
} from '../../../functions/src/shared/chatModels';
import {isRecord} from '../../modules/shared/values';

export interface PersonalChatCall {
  readonly phase: 'plan' | 'chat' | 'investigation';
  readonly onModel?: (id: string) => void;
}

// Cache only a server allowlist rejection, never an account's provider error.
// At most two entries in memory. No probes, transcripts or persistent state.
const unsupported = new Map<string, {owner: string; until: number}>();
const retryAfterMs = 5 * 60_000;

/** Only personal chat opts in. Use the configured model for other features
 * and respect a custom deployment's explicit model. Fallback is safe only
 * on a definitive model rejection, never an ambiguous or billable failure. */
export async function withChatModel<T>(
  configured: string,
  call: PersonalChatCall | undefined,
  signal: AbortSignal | undefined,
  owner: string | undefined,
  run: (model: string, maxOutputTokens: number) => Promise<T>,
): Promise<T> {
  let model =
    !call || configured !== DEFAULT_OPENAI_MODEL
      ? configured
      : call.phase === 'investigation'
      ? INVESTIGATION_MODEL
      : CHAT_MODEL;
  const rejection = unsupported.get(model);
  if (rejection && rejection.owner === owner && Date.now() < rejection.until) {
    model = configured;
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
    model = configured;
    result = await run(model, chatOutputLimit(model));
  }
  if (!signal?.aborted && /^[a-zA-Z0-9._-]{1,64}$/.test(model)) {
    call?.onModel?.(model);
  }
  return result;
}
