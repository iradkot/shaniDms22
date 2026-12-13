import type {MealSnapshot} from '../../modules/journal';
import {
  journalCardStatus,
  type JournalCardStatus,
} from '../journal/journalCard';

export type MealsLocale = 'en' | 'he';

export interface MealCardViewModel extends JournalCardStatus {
  readonly id: MealSnapshot['id'];
  readonly title: string;
  readonly timeLabel: string;
  readonly mealCarbohydratesLabel?: string;
  readonly reportedCarbohydratesLabel?: string;
  readonly tags: readonly string[];
  readonly source: MealSnapshot;
}

const COPY = {
  en: {
    fallbackTitle: 'Meal',
    mealCarbs: (grams: number) => `Meal carbohydrates: ${grams} g`,
    reportedCarbs: (grams: number | null) =>
      grams === null
        ? 'Reported carbohydrates: incomplete'
        : `${grams} g recorded in Nightscout`,
  },
  he: {
    fallbackTitle: 'ארוחה',
    mealCarbs: (grams: number) => `פחמימות בארוחה: ${grams} גר׳`,
    reportedCarbs: (grams: number | null) =>
      grams === null
        ? 'פחמימות שדווחו: מידע חלקי'
        : `ב־Nightscout נרשמו ${grams} גר׳`,
  },
} as const;

export const selectMealCard = (
  meal: MealSnapshot,
  locale: MealsLocale,
  formatTime: (timestamp: number) => string,
): MealCardViewModel => {
  const copy = COPY[locale];
  return {
    id: meal.id,
    title: meal.name ?? copy.fallbackTitle,
    timeLabel: formatTime(meal.mealStart),
    ...(meal.mealCarbohydrates === undefined
      ? {}
      : {
          mealCarbohydratesLabel: copy.mealCarbs(meal.mealCarbohydrates.grams),
        }),
    ...(meal.reportedCarbohydrates === undefined
      ? {}
      : {
          reportedCarbohydratesLabel: copy.reportedCarbs(
            meal.reportedCarbohydrates.totalGrams,
          ),
        }),
    ...journalCardStatus(meal, locale),
    tags: meal.tags,
    source: meal,
  };
};

export const selectMealCards = (
  meals: readonly MealSnapshot[],
  locale: MealsLocale,
  formatTime: (timestamp: number) => string,
): readonly MealCardViewModel[] =>
  meals.map(meal => selectMealCard(meal, locale, formatTime));
