import React from 'react';
import {createRoot} from 'react-dom/client';
import {StyleSheet, View} from 'react-native';
import type {
  DayGraphDataSource,
  DayGraphInsulinEvent,
  DayGraphTimelineItem,
} from '../src/modules/dayGraph';
import type {TrendsDataSource} from '../src/modules/trends';
import {HypoInvestigationModuleView} from '../src/product/hypoInvestigation';
import './styles.css';

/** Synthetic data only. `?scenario=few|unknown`, `?locale=en`. */
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const params = new URLSearchParams(window.location.search);
const locale = params.get('locale') === 'en' ? 'en' : 'he';
const scenario = params.get('scenario');
const nowMs = new Date(2026, 8, 8, 18).getTime();
const now = () => nowMs;
const at = (daysAgo: number, hour: number, minute = 0) =>
  new Date(2026, 8, 8 - daysAgo, hour, minute).getTime();

interface DemoLow {
  readonly startMs: number;
  readonly nadir: number;
  readonly boluses?: readonly number[];
  readonly activity?: true;
  readonly rebound?: true;
  readonly unlogged?: true;
}
const allLows: readonly DemoLow[] = [
  {startMs: at(1, 15, 20), nadir: 61, boluses: [2, 1], rebound: true},
  {startMs: at(2, 2, 40), nadir: 58},
  {startMs: at(3, 15, 5), nadir: 52, boluses: [2.5, 1.2], rebound: true},
  {startMs: at(5, 20, 30), nadir: 63, activity: true, boluses: [1.4]},
  {startMs: at(6, 3, 15), nadir: 50},
  {startMs: at(8, 15, 45), nadir: 64, boluses: [3]},
  {startMs: at(9, 10, 10), nadir: 66, boluses: [2], rebound: true},
  {startMs: at(10, 14, 30), nadir: 60, boluses: [2, 1.5], rebound: true},
  {startMs: at(13, 21, 0), nadir: 65, unlogged: true},
];
const lows = scenario === 'few' ? allLows.slice(0, 2) : allLows;

const glucoseAt = (timestampMs: number): number => {
  for (const low of lows) {
    const minutes = (timestampMs - low.startMs) / MINUTE_MS;
    if (minutes >= 0 && minutes < 30) {
      return Math.round(low.nadir + Math.abs(minutes - 15) / 5);
    }
    if (low.rebound && minutes >= 60 && minutes < 110) {
      return 205;
    }
  }
  return Math.round(128 + Math.sin(timestampMs / (2 * HOUR_MS)) * 32);
};
const dataSource: TrendsDataSource = {
  loadGlucoseSamples: async period =>
    Array.from(
      {length: Math.floor((period.endMs - period.startMs) / (5 * MINUTE_MS))},
      (_, index) => {
        const timestampMs = period.startMs + index * 5 * MINUTE_MS;
        return {timestampMs, valueMgDl: glucoseAt(timestampMs)};
      },
    ),
};
const contextDataSource: DayGraphDataSource = {
  async loadDayGraph({dayStartMs, dayEndMs}) {
    const inDay = (time: number) => time >= dayStartMs && time < dayEndMs;
    const unlogged = lows.some(
      low => low.unlogged === true && inDay(low.startMs),
    );
    const boluses: DayGraphInsulinEvent[] = [
      // An ordinary breakfast bolus shows that insulin logging is active.
      {kind: 'bolus' as const, timestampMs: dayStartMs + 7 * HOUR_MS, units: 3},
      ...lows.flatMap(low =>
        (low.boluses ?? []).map((units, index) => ({
          kind: 'bolus' as const,
          timestampMs: low.startMs - (150 - index * 80) * MINUTE_MS,
          units,
        })),
      ),
    ].filter(event => inDay(event.timestampMs));
    const activities: DayGraphTimelineItem[] = lows
      .filter(low => low.activity === true && inDay(low.startMs))
      .map(low => ({
        kind: 'journal-activity',
        identity: {sourceId: 'journal', recordId: `walk-${low.startMs}`},
        sourceLabel: 'Journal',
        timestampMs: low.startMs - 3 * HOUR_MS,
        endTimestampMs: low.startMs - 2 * HOUR_MS,
        title: locale === 'he' ? 'הליכה' : 'Walking',
      }));
    return {
      glucoseSamples: [],
      timelineItems: activities,
      insulinEvents: scenario === 'unknown' ? [] : boluses,
      freshness: {
        kind: unlogged ? ('stale' as const) : ('fresh' as const),
        fetchedAtMs: nowMs,
      },
    };
  },
};
const thresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};
const noop = () => undefined;

createRoot(document.getElementById('root')!).render(
  <View style={StyleSheet.create({root: {height: '100%'}}).root}>
    <HypoInvestigationModuleView
      contextDataSource={contextDataSource}
      dataSource={dataSource}
      locale={locale}
      now={now}
      onAskAi={noop}
      onFindSimilar={noop}
      onOpenDayGraph={noop}
      thresholds={thresholds}
    />
  </View>,
);
