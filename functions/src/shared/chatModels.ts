// Model IDs for the authenticated Responses proxy. This does not grant access:
// the deployment must still allow each ID and the account must have access.
export const DEFAULT_OPENAI_MODEL = 'gpt-5.5';
export const CHAT_MODEL = 'gpt-6.2-sol';
export const INVESTIGATION_MODEL = 'gpt-6.3-astra';

// Reasoning consumes the same budget as the visible answer.
export const chatOutputLimit = (model: string): number =>
  model === INVESTIGATION_MODEL ? 8_192 : model === CHAT_MODEL ? 4_096 : 2_500;
