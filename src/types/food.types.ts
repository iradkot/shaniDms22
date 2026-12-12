// src/types/food.types.ts

import type {PhotoFile} from 'react-native-vision-camera';
import type {CommonFormattedEvent} from 'app/types/commonEvent.types';
import type {KeyboardType, ReturnKeyType, TextInput} from 'react-native';

export interface FoodItemDTO {
  id: string;
  carbs: number;
  name: string;
  image: string;
  notes: string;
  score: number;
  timestamp: number; // timestamp in milliseconds
  /** User-applied meal tags (e.g. ["pizza"]). Optional — absent for legacy items. */
  tags?: string[];
}

export interface FormattedFoodItemDTO
  extends FoodItemDTO,
    CommonFormattedEvent {
  id: string;
}

// Backwards-compatible alias used throughout the codebase.
// Prefer `FormattedFoodItemDTO` for new code.
export type formattedFoodItemDTO = FormattedFoodItemDTO;

export interface GroupedMeal {
  date: string;
  meals: FormattedFoodItemDTO[];
  count: number;
}

export interface AddFoodItem extends Omit<FoodItemDTO, 'id' | 'image'> {
  image: PhotoFile;
}

export interface EditFoodItem extends Omit<FoodItemDTO, 'image'> {
  image: PhotoFile | {uri: string};
}

export type FoodItemFormProps = {
  submitHandlerRef: React.MutableRefObject<null | (() => void)>;
} & (
  | {foodItem?: never; onSubmit: (foodItem: AddFoodItem) => Promise<void>}
  | {foodItem: FoodItemDTO; onSubmit: (foodItem: EditFoodItem) => Promise<void>}
);

export interface InputControllerProps {
  ref: React.RefObject<TextInput>;
  name: 'name' | 'carbs' | 'notes';
  placeholder: string;
  keyboardType: KeyboardType;
  returnKeyType: ReturnKeyType;
  onSubmitEditing: () => void;
  rules: any;
  selectTextOnFocus?: boolean;
}
