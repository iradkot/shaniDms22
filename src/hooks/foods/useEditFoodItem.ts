import type {EditFoodItem} from 'app/types/food.types';
import {saveLegacyFoodItem} from './saveLegacyFoodItem';

export type {EditFoodItem} from 'app/types/food.types';

const editFoodItem = (item: EditFoodItem) =>
  saveLegacyFoodItem({kind: 'edit', item});
export const useEditFoodItem = () => ({editFoodItem});
