export type LlmRole = 'system' | 'user' | 'assistant';

export type LlmChatMessage = {
  role: LlmRole;
  content: string;
};

export type LlmChatRequest = {
  model: string;
  expectedUserId?: string;
  messages: LlmChatMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  // Optional cancellation signal. Typed as unknown/any for RN TS compatibility.
  abortSignal?: any;
};

export type LlmChatResponse = {
  content: string;
  raw?: unknown;
};

export type LlmProvider = {
  sendChat: (req: LlmChatRequest) => Promise<LlmChatResponse>;
};
