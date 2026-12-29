import React from 'react';
import {createRoot} from 'react-dom/client';
import {StyleSheet, View} from 'react-native';
import {readPatternSamples} from '../src/modules/personalPatterns';
import {AiAnalystModuleView} from '../src/product/ai';
import type {AiAnalystModuleRuntime} from '../src/product/ai/runtime';
import {useRecommendationRuntime} from '../src/product/ai/useRecommendationRuntime';
import './styles.css';

// Synthetic readings only. No provider, credentials or network access.
const params = new URLSearchParams(window.location.search);
const locale = params.get('locale') === 'en' ? 'en' : 'he';
const scenario = params.get('scenario');
const rows = new Map<string, string>();
const storage = {
  getItem: async (key: string) => rows.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    rows.set(key, value);
  },
};

const reading = (timestampMs: number) => {
  const date = new Date(timestampMs);
  const hour = date.getHours() + date.getMinutes() / 60;
  const day = date.getDate();
  const wave = Math.sin(timestampMs / 2_400_000);
  if (day % 3 === 0 && hour >= 2.5 && hour < 3.2) {
    return 62;
  }
  if (hour < 5) {
    return Math.round(112 + 8 * wave);
  }
  if (hour < 12) {
    const weekend = date.getDay() === 6 || date.getDay() === 5;
    return Math.round(158 + (weekend ? 38 : 0) + 20 * wave);
  }
  if (hour < 18) {
    return Math.round(126 + 9 * wave);
  }
  return Math.round(138 + 26 * wave);
};

const samples = (signal: AbortSignal) =>
  readPatternSamples({
    signal,
    read: async (startMs, endMs) => {
      if (scenario === 'error') {
        throw new Error('Synthetic failure');
      }
      const records = [];
      const oldest =
        scenario === 'insufficient' ? Date.now() - 9 * 86_400_000 : 0;
      for (let date = startMs; date <= endMs; date += 300_000) {
        // Leave a few sensor gaps so coverage is realistic.
        if (date >= oldest && Math.floor(date / 7_200_000) % 23 !== 0) {
          records.push({date, sgv: reading(date)});
        }
      }
      return {records, complete: true, freshness: {kind: 'fresh' as const}};
    },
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
    scopeId: 'synthetic-patterns-preview',
    locale,
    storage,
    loadEvidence: async () => 'Synthetic data',
    chat: async () => 'Synthetic answer',
    loadPatternGlucose: async signal => ({
      samples: await samples(signal),
      thresholds: {
        veryLowMaxMgDl: 54,
        targetMinMgDl: 70,
        targetMaxMgDl: 180,
        highMaxMgDl: 250,
      },
    }),
  });
  return (
    <View style={styles.root}>
      <AiAnalystModuleView locale={locale} runtime={runtime} />
    </View>
  );
}
const styles = StyleSheet.create({root: {height: '100%'}});
createRoot(document.getElementById('root')!).render(<Preview />);
