import React from 'react';
import {createRoot} from 'react-dom/client';
import {StyleSheet, View} from 'react-native';
import type {LoopChangesDataSource} from '../src/modules/loopChanges';
import type {TrendsDataSource} from '../src/modules/trends';
import {ClinicReportView} from '../src/product/clinicReport';
import './styles.css';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const OFFSET_MINUTES = 180;
const now = () => Date.UTC(2026, 8, 8, 15);
const params = new URLSearchParams(window.location.search);
const locale = params.get('locale') === 'en' ? 'en' : 'he';
/** partial | empty | error | quiet; anything else is the full demo. */
const scenario = params.get('scenario');

const bump = (hour: number, peak: number, width: number): number =>
  Math.exp(-(((hour - peak) / width) ** 2));

const source: TrendsDataSource = {
  async loadGlucoseSamples({startMs, endMs}) {
    if (scenario === 'error') {
      throw new Error('Development preview load failure');
    }
    if (scenario === 'empty') {
      return [];
    }
    const samples = [];
    for (let at = startMs; at < endMs; at += 5 * MINUTE_MS) {
      const local = at + OFFSET_MINUTES * MINUTE_MS;
      const day = Math.floor(local / DAY_MS);
      const hour = (local % DAY_MS) / (60 * MINUTE_MS);
      if (scenario === 'partial' && (day % 5 < 2 || hour > 20)) {
        continue;
      }
      if (day % 9 === 4 && hour > 9 && hour < 13) {
        continue;
      }
      const quiet = scenario === 'quiet';
      const wave = Math.sin(day * 2.4) * 14 + Math.sin(at / 1.7e6) * 7;
      const value = quiet
        ? 118 + wave * 0.6
        : 128 +
          wave +
          bump(hour, 9, 1.4) * 48 +
          bump(hour, 14, 1.3) * 34 +
          bump(hour, 19.5, 1.9) * (95 + 45 * Math.sin(day * 1.3)) -
          bump(hour, 2.6, 0.9) * (day % 3 === 0 ? 78 : 14);
      samples.push({
        timestampMs: at,
        valueMgDl: Math.round(Math.max(46, value)),
      });
    }
    return samples;
  },
};

const settingsChanges: LoopChangesDataSource = {
  loadGlucoseSamples: period => source.loadGlucoseSamples(period),
  async loadChanges() {
    if (scenario === 'quiet') {
      return [];
    }
    return [
      {
        id: 'demo-ratio',
        changedAtMs: now() - 5 * DAY_MS,
        kind: 'carb_ratio',
        summary: locale === 'he' ? 'ארוחת ערב · 18:00' : 'Dinner · 18:00',
        source: {
          authority: 'authoritative',
          kind: 'nightscout-profile',
          label: 'Demo profile',
        },
        previousValue: {kind: 'scalar', value: 10, unit: 'g/U'},
        nextValue: {kind: 'scalar', value: 9, unit: 'g/U'},
      },
      {
        id: 'demo-switch',
        changedAtMs: now() - 11 * DAY_MS,
        kind: 'other',
        summary:
          locale === 'he' ? 'תועד מעבר פרופיל' : 'Profile switch recorded',
        source: {
          authority: 'observed',
          kind: 'nightscout-profile',
          label: 'Demo profile',
        },
      },
    ];
  },
};

const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: params.get('range') === 'tight' ? 140 : 180,
  highMaxMgDl: 250,
};

const styles = StyleSheet.create({root: {height: '100%'}});
const bannerStyle: React.CSSProperties = {
  padding: '6px 12px',
  textAlign: 'center',
  color: '#627A8C',
  fontSize: 11,
  background: '#EAF1F8',
};

createRoot(document.getElementById('root')!).render(
  <View style={styles.root}>
    <div style={bannerStyle}>
      {locale === 'he'
        ? 'תצוגת פיתוח · נתוני דמה בלבד'
        : 'Development preview · Synthetic data only'}
    </div>
    <ClinicReportView
      appThresholds={thresholds}
      dataSource={source}
      locale={locale}
      now={now}
      settingsChanges={settingsChanges}
      timeZoneOffsetMinutes={OFFSET_MINUTES}
    />
  </View>,
);
