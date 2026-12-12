import type {AddFoodItem} from 'app/types/food.types';
import {saveLegacyFoodItem} from './saveLegacyFoodItem';

const addFoodItem = (item: AddFoodItem) =>
  saveLegacyFoodItem({kind: 'create', item});
export const useAddFoodItem = () => ({addFoodItem});
