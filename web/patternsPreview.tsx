import React from 'react';
import {createRoot} from 'react-dom/client';
import {StyleSheet, View} from 'react-native';
import type {TrendsDataSource} from '../src/modules/trends';
import {TrendsOverviewModuleView} from '../src/product/trends';
import './styles.css';

const DAY_MS = 24 * 60 * 60 * 1000;
const SAMPLE_MS = 5 * 60 * 1000;
const OFFSET_MINUTES = 180;
const now = () => Date.UTC(2026, 8, 8, 18);
const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};
const params = new URLSearchParams(window.location.search);
const locale = params.get('locale') === 'en' ? 'en' : 'he';
/** `?scenario=sparse` keeps four days, to show the not-enough-data states. */
const sparse = params.get('scenario') === 'sparse';

const bump = (minute: number, centre: number, width: number): number =>
  Math.exp(-(((minute - centre) / width) ** 2));

/** Synthetic: some 03:00 lows, evening highs and higher early mornings. */
const syntheticGlucose = (day: number, minute: number): number => {
  const nightLow = day % 3 === 0;
  return Math.round(
    112 +
      Math.sin(minute / 37 + day) * 9 +
      bump(minute, 420, 90) * (day % 2 === 0 ? 34 : 12) +
      bump(minute, 560, 55) * 40 +
      bump(minute, 1230, 75) * (day % 5 < 3 ? 105 : 35) -
      (nightLow ? bump(minute, 190, 35) * 62 : 0) +
      (nightLow && day % 2 === 0 ? bump(minute, 300, 30) * 92 : 0),
  );
};

const source: TrendsDataSource = {
  async loadGlucoseSamples(period) {
    const count = (period.endMs - period.startMs) / SAMPLE_MS;
    return Array.from({length: count}, (_, index) => {
      const timestampMs = period.startMs + index * SAMPLE_MS;
      const localMs = timestampMs + OFFSET_MINUTES * 60_000;
      const day = Math.floor(localMs / DAY_MS);
      const minute = (localMs % DAY_MS) / 60_000;
      return {timestampMs, day, minute};
    })
      .filter(({timestampMs, day, minute}) =>
        sparse
          ? period.endMs - timestampMs < 4 * DAY_MS
          : // One sensor-free afternoon keeps a "no data" patch visible.
            !(day % 7 === 5 && minute >= 780 && minute < 960),
      )
      .map(({timestampMs, day, minute}) => ({
        timestampMs,
        valueMgDl: syntheticGlucose(day, minute),
      }));
  },
};

const Preview = () => (
  <View style={styles.root}>
    <div style={bannerStyle}>
      {locale === 'he'
        ? 'תצוגת פיתוח · נתוני דמה בלבד'
        : 'Development preview · Synthetic data only'}
    </div>
    <TrendsOverviewModuleView
      dataSource={source}
      locale={locale}
      now={now}
      onOpenHypoInvestigation={() => undefined}
      thresholds={thresholds}
      timeZoneOffsetMinutes={OFFSET_MINUTES}
    />
  </View>
);

const styles = StyleSheet.create({root: {height: '100%'}});
const bannerStyle: React.CSSProperties = {
  padding: '6px 12px',
  textAlign: 'center',
  color: '#627A8C',
  fontSize: 11,
  background: '#EAF1F8',
};

createRoot(document.getElementById('root')!).render(<Preview />);
