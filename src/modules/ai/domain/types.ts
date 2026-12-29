import type {SettingsSuggestion} from '../../settingsSuggestions';
import type {AiRecommendationRequest} from './recommendations';

export type AiSpecialistId =
  | 'general-chat'
  | 'hypo-investigation'
  | 'behavior-analysis'
  | 'meal-analysis'
  | 'loop-advice';

export type AiSpecialistCategory = 'primary' | 'investigation' | 'improvement';

export type AiLocale = 'en' | 'he';

export interface AiSpecialistDefinition {
  readonly id: AiSpecialistId;
  readonly category: AiSpecialistCategory;
  readonly copy: Readonly<
    Record<
      AiLocale,
      {
        readonly title: string;
        readonly description: string;
      }
    >
  >;
}

/**
 * A deliberately small, transient reference to product context.
 * It never contains glucose samples, credentials, free-form notes, or prompts.
 */
export type AiConversationFocus =
  | {readonly kind: 'day'; readonly dayStartMs: number}
  | {
      readonly kind: 'period';
      readonly startMs: number;
      readonly endMs: number;
    }
  | {
      readonly kind: 'journal-entry';
      readonly entryKind: 'meal' | 'activity';
      readonly entryId: string;
    }
  | {
      readonly kind: 'external-record';
      readonly recordKind: 'carbohydrate' | 'treatment' | 'activity';
      readonly recordId: string;
    }
  | {
      readonly kind: 'alert-occurrence';
      readonly occurrenceId: string;
    }
  | {readonly kind: 'loop-change'; readonly changeId: string}
  | {readonly kind: 'ai-conversation'; readonly conversationId: string};

export interface AiConversationLaunch {
  readonly specialist: AiSpecialistId;
  /** The exact context shown to the Product User and, when used, sent as user context. */
  readonly visibleContext?: string;
}

export type AiConversationRole = 'user' | 'assistant';

interface ChatComparisonPeriod {
  readonly startDate: string;
  readonly endDate: string;
  readonly below70: number;
  readonly below54: number;
  readonly inTarget: number;
}

/** Fractions of observed sensor time expressed as percentages. The optional
 * time band compares below 70 only, independently of the whole periods. */
export interface ChatComparison {
  readonly targetMin: number;
  readonly targetMax: number;
  readonly current: ChatComparisonPeriod;
  readonly previous: ChatComparisonPeriod;
  readonly window?: {
    readonly hours: string;
    readonly current: number;
    readonly previous: number;
  };
  /** Time-of-day bands measured well enough on both sides. A band missing
   * here has too little data and is never filled in. */
  readonly windows?: readonly {
    readonly hours: string;
    readonly previous: ChatWindowShares;
    readonly current: ChatWindowShares;
  }[];
}

interface ChatWindowShares {
  readonly below70: number;
  readonly inTarget: number;
}

/** Only local question IDs and their historical scope, never model-authored
 * prompts, answers or instructions to fetch data. */
export interface ChatFollowUp {
  readonly startDate: string;
  readonly endDate: string;
  readonly hours: string;
  readonly questions: readonly (
    | 'awareness'
    | 'meal'
    | 'activity'
    | 'verification'
    | 'profileChange'
  )[];
}

export interface AiConversationMessage {
  readonly role: AiConversationRole;
  readonly content: string;
  /** Displayable observations for this answer only, never prompts or raw tool output. */
  readonly checks?: readonly string[];
  readonly comparison?: ChatComparison;
  /** Computed on the device. Shown only after the person opted in. */
  readonly settingsSuggestion?: SettingsSuggestion;
  /** The app offers the opt-in for settings suggestions under this answer. */
  readonly settingsOffer?: true;
  readonly followUp?: ChatFollowUp;
  readonly answeredAt?: number;
  readonly sources?: readonly {readonly title: string; readonly url: string}[];
}

export interface AiConversationSummary {
  /** Earlier messages were removed by the local history retention limit. */
  readonly truncated?: boolean;
  readonly recommendation?: AiRecommendationRequest;
  readonly recommendationFocus?: AiConversationFocus;
  readonly id: string;
  readonly title: string;
  readonly specialist: AiSpecialistId;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly messages: readonly AiConversationMessage[];
}
