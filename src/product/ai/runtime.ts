import type {ChatTranscript} from './chatTranscript';
import type {ChatEndpoint} from '../../services/personalChat/external';
import type {
  AiConversationFocus,
  AiConversationMessage,
  AiConversationSummary,
  AiLocale,
  AiSpecialistId,
  AiRecommendationStart,
  AiRecommendationFeedback,
  AiPatientMemorySnapshot,
  AiMemoryNote,
  AiMemorySuggestion,
} from '../../modules/ai';

export type AiAnalystAvailability =
  | 'ready'
  | 'disabled'
  | 'missing-credentials';

export type AiAnalystSurface =
  | {readonly kind: 'landing'}
  | {readonly kind: 'conversation'}
  | {readonly kind: 'history'}
  | {readonly kind: 'history-detail'; readonly conversationId: string};

export interface AiAnalystModuleSnapshot {
  readonly personalChat?: boolean;
  /** Full current session when it is longer than the retained history. */
  readonly transcript?: ChatTranscript;
  readonly searchQuery?: string;
  readonly chatSources?: {
    endpoints: readonly ChatEndpoint[];
    webEnabled: boolean;
  };
  /** The person accepted the settings-suggestion warning on this device. */
  readonly settingsAdvice?: boolean;
  readonly recommendationContextKey?: string;
  readonly messageFeedback?: Readonly<Record<number, AiRecommendationFeedback>>;
  readonly patientMemory?: AiPatientMemorySnapshot;
  readonly memorySuggestion?: AiMemorySuggestion;
  readonly memoryBusy?: boolean;
  readonly memoryError?: string;
  readonly availability: AiAnalystAvailability;
  readonly surface: AiAnalystSurface;
  readonly activeSpecialist: AiSpecialistId;
  /** Exactly the context shown in the conversation. Never a hidden prompt. */
  readonly visibleContext: string | undefined;
  /** Assistant messages have already passed assistantOutputGuard. */
  readonly messages: readonly AiConversationMessage[];
  readonly draft: string;
  readonly busy: boolean;
  readonly progress: string;
  readonly error: string | undefined;
  /** History belongs only to the active Product User + Workspace scope. */
  readonly history: readonly AiConversationSummary[];
  readonly historyBusy: boolean;
}

/**
 * Deep host seam for the rebuilt AI experience.
 *
 * Implementations own provider calls, tool execution, persistence, Workspace
 * isolation, run cancellation and stale-result rejection. The Product view
 * only renders this snapshot and invokes these explicit advisory actions.
 */
export interface AiAnalystModuleRuntime {
  reviseFromFeedback?(messageIndex: number): Promise<void>;
  startRecommendation?(input: AiRecommendationStart): Promise<void>;
  saveFeedback?:
    | ((
        input: AiRecommendationFeedback & {readonly messageIndex: number},
      ) => Promise<void>)
    | undefined;
  savePatientMemory?(input: {
    readonly enabled: boolean;
    readonly instructions: string;
  }): Promise<void>;
  clearPatientMemory?(): Promise<void>;
  saveMemoryNote?(
    note: Pick<AiMemoryNote, 'text' | 'category'> & {id?: string},
  ): Promise<void>;
  deleteMemoryNote?(id: string): Promise<void>;
  dismissMemorySuggestion?(): void;
  readonly snapshot: AiAnalystModuleSnapshot;
  setDraft(value: string): void;
  start(input: {
    readonly specialist: AiSpecialistId;
    readonly locale: AiLocale;
    readonly focus?: AiConversationFocus;
  }): Promise<void>;
  send(): Promise<void>;
  sendQuestion?(question: string): Promise<void>;
  confirmProfile?(approved: boolean): void;
  /** Turn personal settings suggestions off, or on and then answer `question`
   * (by default the last one asked). */
  setSettingsAdvice?(enabled: boolean, question?: string): Promise<void>;
  confirmSearch?(approved: boolean): void;
  saveChatSources?(
    endpoints: readonly ChatEndpoint[],
    webEnabled: boolean,
  ): Promise<void>;
  retry(): Promise<void>;
  cancel(): void;
  openLanding(): void;
  openHistory(): Promise<void>;
  openHistoryDetail(conversationId: string): void;
  resumeConversation(conversationId: string): Promise<void>;
  deleteConversation(conversationId: string): Promise<void>;
  clearHistory(): Promise<void>;
  openSettings(): void;
  attachMealImage?(): Promise<void>;
}
