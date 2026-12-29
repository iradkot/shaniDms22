import React from 'react';
import {createRoot} from 'react-dom/client';
import {StyleSheet, View} from 'react-native';
import type {PreviousDaySummaryDataSource} from '../src/modules/previousDaySummary';
import {PreviousDaySummaryModuleView} from '../src/product/previousDaySummary';
import './styles.css';

// ?locale=en|he  &scenario=low|steady|sparse|progress
const params = new URLSearchParams(window.location.search);
const locale = params.get('locale') === 'en' ? 'en' : 'he';
const scenario = params.get('scenario') ?? 'low';
const now = () =>
  new Date(2026, 8, 8, scenario === 'progress' ? 2 : 10).getTime();
const midnight = new Date(2026, 8, 8).getTime();
const HOUR = 3_600_000;

const glucoseAt = (ms: number): number | undefined => {
  const hours = (ms - midnight) / HOUR;
  const wave = 122 + 12 * Math.sin(ms / 2_900_000);
  if (hours < -2) {
    return Math.round(wave + 34 * Math.sin(ms / 7_000_000));
  }
  if (scenario === 'sparse') {
    return hours < 2 ? Math.round(wave) : undefined;
  }
  if (scenario === 'steady') {
    return Math.round(wave);
  }
  if (hours < 1.4) {
    return Math.round(148 - 14 * (hours + 2));
  }
  if (hours < 3) {
    return Math.round(59 + 60 * Math.abs(hours - 2.2) ** 1.3);
  }
  return Math.round(104 + 13 * Math.max(0, hours - 3) ** 1.25);
};

const dataSource: PreviousDaySummaryDataSource = {
  loadPreviousDaySummary: async period => ({
    glucoseSamples: Array.from(
      {length: Math.floor((period.endMs - period.startMs) / 300_000)},
      (_, index) => {
        const timestampMs = period.startMs + index * 300_000;
        const valueMgDl = glucoseAt(timestampMs);
        return valueMgDl === undefined ? [] : [{timestampMs, valueMgDl}];
      },
    ).flat(),
    insulinSummary: {quality: 'unavailable'},
    events: [],
  }),
};
const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};

const styles = StyleSheet.create({root: {height: '100%'}});
createRoot(document.getElementById('root')!).render(
  <View style={styles.root}>
    <div style={{padding: 5, textAlign: 'center', fontSize: 11}}>
      תצוגת פיתוח · נתוני דמה בלבד · Synthetic data only
    </div>
    <PreviousDaySummaryModuleView
      dataSource={dataSource}
      locale={locale}
      now={now}
      thresholds={thresholds}
    />
  </View>,
);
