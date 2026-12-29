import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {StyleSheet, View} from 'react-native';
import type {LoopSettingChange} from '../src/modules/loopChanges';
import {
  LoopChangesModuleView,
  type LoopChangesModuleRuntime,
} from '../src/product/loopChanges';
import './styles.css';

const SAMPLE_MS = 5 * 60 * 1000;
const now = () => new Date(2026, 8, 8, 18).getTime();
const params = new URLSearchParams(window.location.search);
const locale = params.get('locale') === 'en' ? 'en' : 'he';
const scenario = params.get('scenario');
const focusedId = params.get('change') ?? undefined;
const he = locale === 'he';
const at = (month: number, day: number) =>
  new Date(2026, month - 1, day, 11, 20).getTime();
const source = {
  authority: 'authoritative',
  kind: 'nightscout-profile',
  label: he ? 'פרופיל לדוגמה' : 'Example profile',
} as const;

// Synthetic history: one recent change, one alone, and two close together.
const changes: readonly LoopSettingChange[] = [
  {
    id: 'recent',
    changedAtMs: at(9, 4),
    kind: 'target',
    summary: he ? 'יעד סוכר · 22:00' : 'Glucose target · 22:00',
    source,
    previousValue: {kind: 'scalar', value: 110, unit: 'mg/dL'},
    nextValue: {kind: 'scalar', value: 115, unit: 'mg/dL'},
  },
  {
    id: 'lows',
    changedAtMs: at(8, 10),
    kind: 'carb_ratio',
    summary: he ? 'יחס פחמימה · 07:00' : 'Carbohydrate ratio · 07:00',
    source,
    previousValue: {kind: 'scalar', value: 10, unit: 'g/U'},
    nextValue: {kind: 'scalar', value: 9, unit: 'g/U'},
  },
  {
    id: 'stacked-b',
    changedAtMs: at(7, 8),
    kind: 'basal',
    summary: he ? 'קצב בזאלי · 03:00' : 'Basal rate · 03:00',
    source,
    previousValue: {kind: 'scalar', value: 0.8, unit: 'U/h'},
    nextValue: {kind: 'scalar', value: 0.7, unit: 'U/h'},
  },
  {
    id: 'stacked-a',
    changedAtMs: at(7, 3),
    kind: 'isf',
    summary: he ? 'רגישות לאינסולין · 00:00' : 'Insulin sensitivity · 00:00',
    source,
    previousValue: {kind: 'scalar', value: 45, unit: 'mg/dL/U'},
    nextValue: {kind: 'scalar', value: 50, unit: 'mg/dL/U'},
  },
];

/** Lows and highs per day, as a share of readings, differ between eras. */
const eraFor = (timestampMs: number) =>
  timestampMs >= at(8, 10)
    ? {low: 0.062, high: 0.17}
    : timestampMs >= at(7, 8)
    ? {low: 0.022, high: 0.27}
    : {low: 0.06, high: 0.26};

const runtime: LoopChangesModuleRuntime = {
  dataSource: {
    loadChanges: async period =>
      scenario === 'empty'
        ? []
        : changes.filter(
            change =>
              change.changedAtMs >= period.startMs &&
              change.changedAtMs < period.endMs,
          ),
    async loadGlucoseSamples(period) {
      if (scenario === 'error') {
        throw new Error('Development preview load failure');
      }
      const count = Math.floor((period.endMs - period.startMs) / SAMPLE_MS);
      return Array.from({length: count}, (_, index) => {
        const timestampMs = period.startMs + index * SAMPLE_MS;
        const date = new Date(timestampMs);
        const slot = date.getHours() * 12 + Math.floor(date.getMinutes() / 5);
        const day = date.getMonth() * 31 + date.getDate();
        const era = eraFor(timestampMs);
        const low = era.low * (1 + 0.6 * Math.sin(day * 2.4)) * 288;
        const high = era.high * (1 + 0.45 * Math.sin(day * 1.7)) * 288;
        const valueMgDl =
          slot < low
            ? slot < low * 0.2
              ? 50
              : 63
            : slot >= 100 && slot < 100 + high
            ? 215
            : Math.round(125 + 25 * Math.sin(slot / 14));
        return {timestampMs, valueMgDl};
      }).filter(sample => {
        // A sensor gap leaves one day per fortnight under 70% coverage.
        const date = new Date(sample.timestampMs);
        if (sample.timestampMs >= now()) {
          return false;
        }
        return date.getDate() % 15 !== 0 || date.getHours() < 9;
      });
    },
  },
  thresholds: {
    veryLowMaxMgDl: 54,
    targetMinMgDl: 70,
    targetMaxMgDl: 180,
    highMaxMgDl: 250,
  },
  onAskAiAdvisor: () => undefined,
  onOpenDayGraph: () => undefined,
};

function Preview() {
  const [focus] = useState(
    focusedId === undefined
      ? undefined
      : ({kind: 'loop-change', changeId: focusedId} as const),
  );
  return (
    <View style={styles.root}>
      <div style={bannerStyle}>
        {he
          ? 'תצוגת פיתוח · נתוני דמה בלבד'
          : 'Development preview · Synthetic data only'}
      </div>
      <LoopChangesModuleView
        {...(focus === undefined ? {} : {focus})}
        locale={locale}
        now={now}
        runtime={runtime}
      />
    </View>
  );
}

const styles = StyleSheet.create({root: {height: '100%'}});
const bannerStyle: React.CSSProperties = {
  padding: '6px 12px',
  textAlign: 'center',
  color: '#627A8C',
  fontSize: 11,
  background: '#EAF1F8',
};

createRoot(document.getElementById('root')!).render(<Preview />);
