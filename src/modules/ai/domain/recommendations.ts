import type {AiConversationFocus, AiLocale} from './types';

export interface AiRecommendationRequest {
  readonly kind: 'chat' | 'now' | 'meal' | 'weekly' | 'monthly' | 'guided';
  readonly horizon?: 'weekly' | 'monthly';
  readonly mealSize?: 'small' | 'medium' | 'large';
  readonly focus?: 'food' | 'routine' | 'care-team';
  readonly goal?: 'steadier-glucose' | 'fewer-lows' | 'easier-routine';
  readonly responseStyle?: 'brief' | 'detailed';
  readonly patientNotes?: string;
}

export interface AiRecommendationStart {
  readonly request: AiRecommendationRequest;
  readonly locale: AiLocale;
  readonly focus?: AiConversationFocus;
}

export interface AiRecommendationFeedback {
  readonly rating: 'helpful' | 'not-helpful';
  readonly reasons: readonly string[];
  readonly comment?: string;
}

export const MAX_MEMORY_NOTES = 40;
export const MAX_MEMORY_NOTE_LENGTH = 320;
export type AiMemoryCategory =
  | 'personal'
  | 'preference'
  | 'routine'
  | 'temporary';

export interface AiMemoryNote {
  readonly id: string;
  readonly text: string;
  readonly updatedAt: number;
  readonly category: AiMemoryCategory;
}

export type AiMemorySuggestion = Pick<AiMemoryNote, 'text' | 'category'> & {
  readonly replacesId?: string;
};

export interface AiPatientMemorySnapshot {
  readonly notes?: readonly AiMemoryNote[];
  readonly enabled: boolean;
  readonly instructions: string;
  readonly feedbackCount: number;
  readonly questionCount: number;
}
