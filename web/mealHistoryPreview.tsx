import React from 'react';
import {createRoot} from 'react-dom/client';
import {ScrollView, StyleSheet} from 'react-native';
import type {DayGraphDataSource} from '../src/modules/dayGraph';
import type {ComparableMealFacts} from '../src/modules/eventOutcomes';
import {
  MealHistoryCard,
  MealInProgressCard,
} from '../src/product/meals/MealHistoryCard';
import './styles.css';

/** ?locale=en · ?scenario=few|empty|error|progress — synthetic data only. */
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const NOW = new Date(2026, 8, 8, 21).getTime();
const params = new URLSearchParams(window.location.search);
const locale = params.get('locale') === 'en' ? 'en' : 'he';
const scenario = params.get('scenario');

type PreviewMeal = {
  readonly daysAgo: number;
  readonly carbs: number;
  readonly before: number;
  readonly rise: number;
  readonly peakAt: number;
  readonly settle: number;
  readonly bolusAt?: number;
  readonly snackAt?: number;
};

const MEALS: readonly PreviewMeal[] = [
  {daysAgo: 3, carbs: 60, before: 112, rise: 58, peakAt: 75, settle: 14, bolusAt: -14},
  {daysAgo: 6, carbs: 65, before: 138, rise: 96, peakAt: 95, settle: 42, bolusAt: 8},
  {daysAgo: 10, carbs: 55, before: 104, rise: 47, peakAt: 65, settle: -6, bolusAt: -18},
  {daysAgo: 13, carbs: 60, before: 121, rise: 74, peakAt: 80, settle: 22, bolusAt: -4},
  {daysAgo: 17, carbs: 70, before: 129, rise: 88, peakAt: 90, settle: 35},
  {daysAgo: 20, carbs: 60, before: 117, rise: 80, peakAt: 85, settle: 20, snackAt: 70},
  {daysAgo: 24, carbs: 50, before: 98, rise: 52, peakAt: 70, settle: 8, bolusAt: -12},
  {daysAgo: 31, carbs: 60, before: 126, rise: 63, peakAt: 75, settle: 18, bolusAt: -15},
  {daysAgo: 38, carbs: 65, before: 109, rise: 55, peakAt: 70, settle: 4, bolusAt: -11},
];

const startOf = (meal: PreviewMeal): number =>
  NOW - meal.daysAgo * DAY_MS - (90 + ((meal.daysAgo * 7) % 50)) * MINUTE_MS;

const glucoseAt = (meal: PreviewMeal, minutes: number): number => {
  const ease = (share: number) => (1 - Math.cos(Math.PI * share)) / 2;
  const base =
    minutes <= 0
      ? 0
      : minutes <= meal.peakAt
      ? meal.rise * ease(minutes / meal.peakAt)
      : meal.rise +
        (meal.settle - meal.rise) *
          ease((minutes - meal.peakAt) / (180 - meal.peakAt));
  return Math.round(meal.before + base);
};

const shown =
  scenario === 'empty'
    ? []
    : scenario === 'few' || scenario === 'progress'
    ? MEALS.slice(0, 2)
    : MEALS;

const facts: readonly ComparableMealFacts[] = shown.map(meal => ({
  id: `preview-${meal.daysAgo}`,
  mealStartMs: startOf(meal),
  name: locale === 'he' ? 'פסטה' : 'Pasta',
  tags: [],
  carbohydratesGrams: meal.carbs,
}));

const source: DayGraphDataSource = {
  async loadDayGraph(period) {
    const meal = MEALS.find(
      item =>
        startOf(item) >= period.dayStartMs && startOf(item) < period.dayEndMs,
    );
    if (scenario === 'error' || meal === undefined) {
      throw new Error('Development preview load failure');
    }
    const mealStart = startOf(meal);
    return {
      glucoseSamples: Array.from({length: 46}, (_, index) => {
        const minutes = (index - 9) * 5;
        return {
          identity: {sourceId: 'preview', recordId: `bg-${index}`},
          timestampMs: mealStart + minutes * MINUTE_MS,
          valueMgDl: glucoseAt(meal, minutes),
        };
      }),
      timelineItems:
        meal.snackAt === undefined
          ? []
          : [
              {
                kind: 'external-carb' as const,
                identity: {sourceId: 'preview', recordId: 'snack'},
                sourceLabel: 'Nightscout',
                timestampMs: mealStart + meal.snackAt * MINUTE_MS,
                title: 'Carb Correction',
                carbohydratesGrams: 20,
              },
            ],
      insulinEvents:
        meal.bolusAt === undefined
          ? []
          : [
              {
                kind: 'bolus' as const,
                timestampMs: mealStart + meal.bolusAt * MINUTE_MS,
                units: 5,
              },
              ...(meal.daysAgo % 2 === 0
                ? [
                    {
                      kind: 'bolus' as const,
                      timestampMs: mealStart + 100 * MINUTE_MS,
                      units: 0.8,
                    },
                  ]
                : []),
            ],
      freshness: {kind: 'fresh', fetchedAtMs: NOW},
    };
  },
};

const Preview = () => (
  <ScrollView contentContainerStyle={styles.content} style={styles.root}>
    <div style={bannerStyle}>
      {locale === 'he'
        ? 'תצוגת פיתוח · נתוני דמה בלבד'
        : 'Development preview · Synthetic data only'}
    </div>
    {scenario === 'progress' ? (
      <MealInProgressCard
        locale={locale}
        windowEndLabel={new Intl.DateTimeFormat(
          locale === 'he' ? 'he-IL' : 'en-US',
          {hour: '2-digit', minute: '2-digit'},
        ).format(NOW + 70 * MINUTE_MS)}
      />
    ) : null}
    <MealHistoryCard
      cacheOwner={source}
      dataSource={source}
      locale={locale}
      matchedByName
      meals={facts}
      nowMs={NOW}
    />
  </ScrollView>
);

const styles = StyleSheet.create({
  root: {backgroundColor: '#FFFFFF', height: '100%'},
  content: {padding: 16},
});
const bannerStyle: React.CSSProperties = {
  padding: '6px 12px',
  textAlign: 'center',
  color: '#627A8C',
  fontSize: 11,
  background: '#EAF1F8',
};

createRoot(document.getElementById('root')!).render(<Preview />);
