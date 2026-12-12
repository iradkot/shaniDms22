import {useState, type Dispatch, type SetStateAction} from 'react';
import {useFormSubmission} from '../useFormSubmission';
import {
  useNavigation,
  type NavigationProp,
  type ParamListBase,
} from '@react-navigation/native';
import {HOME_TAB_SCREEN} from 'app/constants/SCREEN_NAMES';
import type {FoodItemDTO} from 'app/types/food.types';

export interface FoodItemRouteParams {
  setFsFoodItems?: Dispatch<SetStateAction<FoodItemDTO[]>>;
}

export const mergeSavedFoodItem = (
  previous: FoodItemDTO[],
  saved: FoodItemDTO,
) => {
  const index = previous.findIndex(item => item.id === saved.id);
  if (index < 0) return [...previous, saved];
  // Preserve list order and remove duplicates left by older edit screens.
  return previous.flatMap((item, position) =>
    position === index ? [saved] : item.id === saved.id ? [] : [item],
  );
};

export const useFoodItemSubmission = <T>(
  save: (item: T) => Promise<FoodItemDTO>,
  updateItems: FoodItemRouteParams['setFsFoodItems'],
  destination: string,
) => {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const [error, setError] = useState<string | null>(null);
  const {
    isSubmitting: isLoading,
    onSubmit,
    submitHandlerRef,
  } = useFormSubmission<T>(
    async item => {
      setError(null);
      const saved = await save(item);
      updateItems?.(previous => mergeSavedFoodItem(previous, saved));
      navigation.reset({
        index: 1,
        routes: [{name: HOME_TAB_SCREEN}, {name: destination}],
      });
      navigation.goBack();
    },
    cause =>
      setError(cause instanceof Error ? cause.message : 'Could not save meal.'),
  );

  return {isLoading, error, onSubmit, submitHandlerRef};
};
