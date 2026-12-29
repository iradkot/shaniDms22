import React from 'react';
import {createRoot} from 'react-dom/client';
import {StyleSheet, View} from 'react-native';
import {
  simulateClosedLoop,
  START_MS,
} from '../__tests__/modules/settingsSuggestions/virtualPatient';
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
const DAY = 24 * HOUR;
const now = Date.now();
// A closed-loop virtual patient: Loop hides most of the error from glucose
// by adding and withholding insulin, as it does for a real Loop user.
const PROFILE = {
  basal: [
    {minutes: 0, value: 0.8},
    {minutes: 360, value: 0.95},
    {minutes: 1320, value: 0.85},
  ],
  isf: [{minutes: 0, value: 45}],
  carbRatio: [
    {minutes: 0, value: 10},
    {minutes: 1020, value: 9},
  ],
  diaHours: 6,
};
const PATIENT_DAYS = 21;
const run = simulateClosedLoop({
  days: PATIENT_DAYS,
  profile: PROFILE,
  basalFactor: hour => (hour < 6 ? 1.2 : 1),
  carbRatioFactor: 0.84,
  noiseMgdl: 3,
  seed: 7,
});
const shift =
  Math.floor(now / DAY) * DAY - (START_MS + PATIENT_DAYS * DAY);
const origin = START_MS + shift;
const iso = (ms: number) => new Date(ms + shift).toISOString();
const treatments: Record<string, unknown>[] = [
  ...run.input.boluses.map((bolus, index) => ({
    _id: `b-${index}`,
    eventType: 'Correction Bolus',
    created_at: iso(bolus.timestampMs),
    insulin: bolus.units,
  })),
  ...run.input.carbs.map((entry, index) => ({
    _id: `c-${index}`,
    eventType: 'Carb Correction',
    created_at: iso(entry.timestampMs),
    carbs: entry.grams,
  })),
  ...run.input.basalDeliveries.map((delivery, index) => ({
    _id: `t-${index}`,
    eventType: 'Temp Basal',
    enteredBy: 'loop://preview',
    created_at: iso(delivery.startMs),
    duration: (delivery.endMs - delivery.startMs) / 60_000,
    amount: delivery.units,
  })),
];
const readings = run.input.glucose.map(reading => ({
  date: reading.timestampMs + shift,
  sgv: Math.round(reading.mgdl),
}));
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
      timeZone: 'UTC',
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
