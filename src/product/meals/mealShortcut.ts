import {emptyMealDraft, type MealDraft} from './formModel';
import type {MealsLocale} from './selectors';

// The URL identifies a preset only. Amounts and labels are always local.
const PRESETS = {
  'meal-juice': {grams: '10', en: 'Juice', he: 'מיץ'},
  'meal-small': {grams: '20', en: 'Small meal', he: 'ארוחה קטנה'},
  'meal-medium': {grams: '40', en: 'Medium meal', he: 'ארוחה בינונית'},
  'meal-large': {grams: '60', en: 'Large meal', he: 'ארוחה גדולה'},
  'meal-custom': {grams: '', en: '', he: ''},
} as const;

export type MealShortcut = keyof typeof PRESETS;

export const isMealShortcut = (value: unknown): value is MealShortcut =>
  typeof value === 'string' &&
  Object.prototype.hasOwnProperty.call(PRESETS, value);

export const mealShortcutDraft = (
  shortcut: MealShortcut,
  locale: MealsLocale,
  now: number,
): MealDraft => ({
  ...emptyMealDraft(now),
  name: PRESETS[shortcut][locale],
  mealCarbohydrates: PRESETS[shortcut].grams,
});
