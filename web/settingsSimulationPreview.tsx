import React from 'react';
import {createRoot} from 'react-dom/client';
import {ScrollView, StyleSheet, View} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import type {
  SettingsSimulation,
  SettingsSimulationPoint,
} from '../src/modules/settingsSuggestions/domain/simulationTypes';
import {ChatSettingsSimulation} from '../src/product/ai/SettingsSimulationFullScreen';
import './styles.css';

// A synthetic person only. No provider, credentials or network access.
// Their nights run high, lunch spikes, and late afternoon drifts low.
// ?locale=en|he  ?wide=1 opens the wide view  ?rotate=always|never forces it.
const params = new URLSearchParams(window.location.search);
const locale = params.get('locale') === 'en' ? 'en' : 'he';
const rotate = params.get('rotate');

const bump = (hour: number, centre: number, width: number, size: number) =>
  size * Math.exp(-(((hour - centre) / width) ** 2));
const points: SettingsSimulationPoint[] = [];
for (let minute = 0; minute < 1440; minute += 5) {
  // A sensor gap, so the lines show how they break.
  if (minute >= 600 && minute < 640) {
    continue;
  }
  const hour = minute / 60;
  const actual =
    128 +
    bump(hour, 5.5, 3.2, 58) +
    bump(hour, 14.2, 1.5, 72) -
    bump(hour, 17.3, 1.1, 62) +
    bump(hour, 21, 1.6, 30) +
    3 * Math.sin(hour * 2.1);
  const simulated =
    actual -
    bump(hour, 5.2, 3.4, 44) -
    bump(hour, 14.4, 1.7, 30) +
    bump(hour, 17.3, 1.3, 20) -
    bump(hour, 21.2, 1.8, 8);
  const spread = 16 + bump(hour, 14.2, 2, 22) + bump(hour, 5.5, 3, 8);
  points.push({
    minute,
    actual: Math.round(actual),
    low: Math.round(actual - spread),
    high: Math.round(actual + spread * 1.25),
    simulated: Math.round(simulated),
  });
}
const share = (test: (p: SettingsSimulationPoint) => boolean) =>
  Math.round((points.filter(test).length / points.length) * 1000) / 10;
const lowest = points.reduce((a, b) => (b.simulated < a.simulated ? b : a));
const biggest = points.reduce((a, b) =>
  Math.abs(b.simulated - b.actual) > Math.abs(a.simulated - a.actual) ? b : a,
);
const simulation: SettingsSimulation = {
  days: 14,
  targetMin: 70,
  targetMax: 180,
  points,
  markers: [
    {minute: 0, kind: 'basalUp', value: 18},
    {minute: 720, kind: 'carbRatio', value: -10},
    {minute: 900, kind: 'basalDown', value: -8},
    {minute: 1080, kind: 'sensitivity', value: 6},
    {minute: lowest.minute, kind: 'lowRisk', value: lowest.simulated},
    {
      minute: biggest.minute,
      kind: 'biggestEffect',
      value: biggest.simulated - biggest.actual,
    },
  ],
  summary: {
    inRangeNow: share(p => p.actual >= 70 && p.actual <= 180),
    inRangeSimulated: share(p => p.simulated >= 70 && p.simulated <= 180),
    below70Now: share(p => p.actual < 70),
    below70Simulated: share(p => p.simulated < 70),
  },
};

function Preview() {
  return (
    <SafeAreaProvider>
      <ScrollView style={styles.page} contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <ChatSettingsSimulation
            simulation={simulation}
            locale={locale}
            index={0}
            initiallyWide={params.get('wide') === '1'}
            rotate={
              rotate === 'always' || rotate === 'never' ? rotate : undefined
            }
          />
        </View>
      </ScrollView>
    </SafeAreaProvider>
  );
}
// The card mimics the chat card the chart will sit in.
const styles = StyleSheet.create({
  page: {height: '100%', backgroundColor: '#F5F8F5'},
  content: {padding: 12},
  card: {
    padding: 14,
    paddingTop: 0,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: '#D50000',
    backgroundColor: '#FFFFFF',
  },
});
createRoot(document.getElementById('root')!).render(<Preview />);
