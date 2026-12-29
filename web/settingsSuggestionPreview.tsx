import React from 'react';
import {createRoot} from 'react-dom/client';
import {StyleSheet, View} from 'react-native';
import {insulinCurve} from '../src/modules/settingsSuggestions';
import {AiAnalystModuleView} from '../src/product/ai';
import type {AiAnalystModuleRuntime} from '../src/product/ai/runtime';
import {useRecommendationRuntime} from '../src/product/ai/useRecommendationRuntime';
import {createChatSettings} from '../src/services/personalChat/settingsSuggestion';
import './styles.css';

// A synthetic person only. No provider, credentials or network access.
// Their real overnight basal need is higher than scheduled, and lunch needs
// more insulin than the recorded carb ratio gives.
const params = new URLSearchParams(window.location.search);
const locale = params.get('locale') === 'en' ? 'en' : 'he';
const rows = new Map<string, string>();
const storage = {
  getItem: async (key: string) => rows.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    rows.set(key, value);
  },
};

const HOUR = 3_600_000;
const now = Date.now();
const origin = new Date(now - 20 * 24 * HOUR).setHours(0, 0, 0, 0);
const treatments: Record<string, unknown>[] = [];
const doses: {at: number; units: number}[] = [];
const meals: {at: number; grams: number}[] = [];
for (let day = 0; day < 21; day++) {
  const midnight = new Date(origin).setDate(new Date(origin).getDate() + day);
  const bolus = (hour: number, units: number, carbs?: number) => {
    const at = midnight + hour * HOUR;
    doses.push({at, units});
    if (carbs) {
      meals.push({at, grams: carbs});
    }
    treatments.push({
      _id: `t-${day}-${hour}`,
      eventType: carbs ? 'Meal Bolus' : 'Correction Bolus',
      created_at: new Date(at).toISOString(),
      insulin: units,
      ...(carbs ? {carbs} : {}),
    });
  };
  bolus(7, 1.3);
  bolus(13, 4.5, 45);
  bolus(19.5, 1.1);
}
const readings: {date: number; sgv: number}[] = [];
let glucose = 112;
for (let at = origin; at < now; at += 300_000) {
  const hour = new Date(at).getHours();
  let activity = 0;
  for (const dose of doses) {
    activity += dose.units * insulinCurve((at - dose.at) / 60_000, 6).activity;
  }
  let carbEffect = 0;
  for (const meal of meals) {
    if (at >= meal.at && at < meal.at + 3 * HOUR) {
      carbEffect += (meal.grams * (45 / 8.2)) / 36;
    }
  }
  const need = hour < 6 ? 0.21 : hour >= 15 && hour < 18 ? -0.08 : 0;
  glucose +=
    -activity * 45 * 5 +
    carbEffect +
    (need * 45) / 12 +
    1.6 * Math.sin(at / 1_700_000);
  glucose = Math.max(55, Math.min(320, glucose));
  if (Math.floor(at / 7_200_000) % 29 !== 0) {
    readings.push({date: at, sgv: Math.round(glucose)});
  }
}
const fresh = {kind: 'fresh' as const, fetchedAtMs: now};
const settings = createChatSettings({
  assertCurrentSource: () => undefined,
  now: () => now,
  glucose: async (start, end) => ({
    records: readings.filter(row => row.date >= start && row.date <= end),
    complete: true,
    freshness: fresh,
  }),
  treatments: async (start, end) => ({
    records: treatments.filter(row => {
      const at = Date.parse(String(row.created_at));
      return at >= start && at <= end;
    }),
    complete: true,
    freshness: fresh,
  }),
  readProfiles: async () => [
    {
      effectiveFromMs: origin - 40 * 24 * HOUR,
      timeZone: null,
      units: {
        carbRatio: 'g/U',
        isf: 'mg/dL/U',
        basal: 'U/h',
        targetLow: 'mg/dL',
        targetHigh: 'mg/dL',
      },
      schedules: {
        basal: [
          {from: '00:00', value: 0.8},
          {from: '06:00', value: 0.95},
          {from: '22:00', value: 0.85},
        ],
        isf: [{from: '00:00', value: 45}],
        carbRatio: [
          {from: '00:00', value: 10},
          {from: '17:00', value: 9},
        ],
      },
      diaHours: 6,
      overrideRecorded: false,
    },
  ],
});

const noop = async () => undefined;
const base: AiAnalystModuleRuntime = {
  snapshot: {
    availability: 'ready',
    surface: {kind: 'landing'},
    activeSpecialist: 'general-chat',
    visibleContext: undefined,
    messages: [],
    draft: '',
    busy: false,
    progress: '',
    error: undefined,
    history: [],
    historyBusy: false,
  },
  setDraft: () => undefined,
  start: noop,
  send: noop,
  retry: noop,
  cancel: () => undefined,
  openLanding: () => undefined,
  openHistory: noop,
  openHistoryDetail: () => undefined,
  resumeConversation: noop,
  deleteConversation: noop,
  clearHistory: noop,
  openSettings: () => undefined,
};

function Preview() {
  const runtime = useRecommendationRuntime(base, {
    scopeId: 'synthetic-settings-preview',
    locale,
    storage,
    loadEvidence: async () => 'Synthetic data',
    chat: async () => 'Synthetic answer',
    chatTools: {settings},
  });
  return (
    <View style={styles.root}>
      <AiAnalystModuleView locale={locale} runtime={runtime} />
    </View>
  );
}
const styles = StyleSheet.create({root: {height: '100%'}});
createRoot(document.getElementById('root')!).render(<Preview />);
