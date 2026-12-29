import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Svg, {Circle, Line, Path, Rect, Text as SvgText} from 'react-native-svg';
import type {NightReport} from '../../modules/previousDaySummary';
import {formatTime} from '../time/formatEventTime';
import {productUiTokens} from '../ui';

type Locale = 'en' | 'he';
const ltr = (value: string): string => `\u2066${value}\u2069`;
const mgDl = (value: number): string => ltr(`${Math.round(value)} mg/dL`);

const COPY = {
  en: {
    title: 'Night report',
    inProgress: 'The night is still in progress',
    inProgressDetail: 'The full report will be ready after 06:00.',
    unavailable: 'Not enough data for a night report',
    unavailableDetail: (minimum: number) =>
      `At least ${minimum}% sensor coverage is needed for this night.`,
    steady: 'The night stayed mostly in range',
    allInRange: 'The night stayed in range',
    noLows: (minimum: number) =>
      `No period of 15 minutes or more below ${mgDl(minimum)}`,
    lows: (count: number, time: string) =>
      count === 1
        ? `One period of low glucose, starting at ${time}`
        : `${count} periods of low glucose, the first at ${time}`,
    start: (time: string) => `Glucose at ${time}`,
    noStart: 'No reading near 22:00',
    inRange: 'Time in range',
    lowest: (time: string) => `Lowest value, ${time}`,
    lowTime: 'Time in low periods',
    minutes: (value: number) => `${value} min`,
    rise: 'Early morning rise',
    riseDetail: (from: string, time: string, to: string) =>
      `From ${from} at ${time}, the lowest after 03:00, to a median of ${to} between 05:30 and 06:00.`,
    noRise:
      'Not enough readings between 03:00 and 06:00 to describe the early morning.',
    evidence: (valid: number, expected: number, coverage: number) =>
      `${valid} of ${expected} expected readings, ${coverage}% coverage`,
    chart: 'Glucose through the night',
  },
  he: {
    title: 'דוח לילה',
    inProgress: 'הלילה עדיין נמשך',
    inProgressDetail: 'הדוח המלא יהיה מוכן אחרי 06:00.',
    unavailable: 'אין מספיק נתונים לדוח לילה',
    unavailableDetail: (minimum: number) =>
      `נדרש כיסוי חיישן של ${minimum}% לפחות בלילה הזה.`,
    steady: 'הלילה נשאר ברובו בטווח',
    allInRange: 'הלילה נשאר בטווח',
    noLows: (minimum: number) =>
      `לא נצפו 15 דקות רצופות או יותר מתחת ל־${mgDl(minimum)}`,
    lows: (count: number, time: string) =>
      count === 1
        ? `פרק זמן אחד של סוכר נמוך, החל מ־${time}`
        : `${count} פרקי זמן של סוכר נמוך, הראשון ב־${time}`,
    start: (time: string) => `סוכר ב־${time}`,
    noStart: 'אין קריאה סמוך ל־22:00',
    inRange: 'זמן בטווח',
    lowest: (time: string) => `הערך הנמוך ביותר, ${time}`,
    lowTime: 'משך הזמן הנמוך',
    minutes: (value: number) => `${value} דק׳`,
    rise: 'עלייה לפנות בוקר',
    riseDetail: (from: string, time: string, to: string) =>
      `מ־${from} ב־${time}, הנמוך ביותר אחרי 03:00, לחציון של ${to} בין 05:30 ל־06:00.`,
    noRise:
      'אין מספיק קריאות בין 03:00 ל־06:00 כדי לתאר את שעות הבוקר המוקדמות.',
    evidence: (valid: number, expected: number, coverage: number) =>
      `${valid} מתוך ${expected} קריאות צפויות, כיסוי ${coverage}%`,
    chart: 'הסוכר לאורך הלילה',
  },
};

const WIDTH = 320;
const LEFT = 30;
const BOTTOM = 92;

function NightSparkline({
  report,
  locale,
}: {
  readonly report: NightReport;
  readonly locale: Locale;
}) {
  const {samples, nominalPeriod, thresholds} = report;
  if (!samples.length) {
    return null;
  }
  const values = samples.map(sample => sample.valueMgDl);
  const floor = Math.min(thresholds.targetMinMgDl, ...values) - 12;
  const ceiling = Math.max(thresholds.targetMaxMgDl, ...values) + 12;
  const span = nominalPeriod.endMs - nominalPeriod.startMs;
  const x = (ms: number) =>
    LEFT + ((WIDTH - LEFT - 6) * (ms - nominalPeriod.startMs)) / span;
  const y = (value: number) =>
    BOTTOM - ((BOTTOM - 6) * (value - floor)) / (ceiling - floor);
  let previousMs: number | undefined;
  const path = samples
    .map(sample => {
      // A gap stays visible as a gap instead of an invented line.
      const joined =
        previousMs !== undefined &&
        sample.timestampMs - previousMs <= report.expectedSampleIntervalMs * 3;
      previousMs = sample.timestampMs;
      return `${joined ? 'L' : 'M'}${x(sample.timestampMs)},${y(
        sample.valueMgDl,
      )}`;
    })
    .join(' ');
  const ticks = [
    nominalPeriod.startMs,
    nominalPeriod.startMs + span / 2,
    nominalPeriod.endMs,
  ];
  return (
    <View
      accessible
      accessibilityLabel={`${COPY[locale].chart}, ${Math.min(
        ...values,
      )}–${Math.max(...values)} mg/dL`}
      style={s.chart}
      testID="night-report-sparkline">
      <Svg width="100%" height={112} viewBox={`0 0 ${WIDTH} 112`}>
        <Rect
          x={LEFT}
          y={y(thresholds.targetMaxMgDl)}
          width={WIDTH - LEFT - 6}
          height={y(thresholds.targetMinMgDl) - y(thresholds.targetMaxMgDl)}
          fill="#E8F5EF"
        />
        {[thresholds.targetMinMgDl, thresholds.targetMaxMgDl].map(value => (
          <React.Fragment key={value}>
            <Line
              x1={LEFT}
              x2={WIDTH - 6}
              y1={y(value)}
              y2={y(value)}
              stroke="#BDD7CE"
            />
            <SvgText
              x={LEFT - 5}
              y={y(value) + 4}
              textAnchor="end"
              fontSize={11}
              fill="#5C6875">
              {value}
            </SvgText>
          </React.Fragment>
        ))}
        <Path
          d={path}
          fill="none"
          stroke="#4F609A"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {samples
          .filter(sample => sample.valueMgDl < thresholds.targetMinMgDl)
          .map(sample => (
            <Circle
              key={sample.timestampMs}
              cx={x(sample.timestampMs)}
              cy={y(sample.valueMgDl)}
              r={2.5}
              fill="#B3432B"
            />
          ))}
        {ticks.map((ms, index) => (
          <SvgText
            key={ms}
            x={x(ms)}
            y={108}
            textAnchor={index === 0 ? 'start' : index === 1 ? 'middle' : 'end'}
            fontSize={11}
            fill="#5C6875">
            {formatTime(ms, locale)}
          </SvgText>
        ))}
      </Svg>
    </View>
  );
}

const Fact = ({
  label,
  value,
  rtl,
}: {
  readonly label: string;
  readonly value: string;
  readonly rtl: boolean;
}) => (
  <View style={s.fact}>
    <Text style={[s.factValue, rtl && s.rtl]}>{value}</Text>
    <Text style={[s.note, rtl && s.rtl]}>{label}</Text>
  </View>
);

export function NightReportCard({
  locale,
  report,
}: {
  readonly locale: Locale;
  readonly report: NightReport;
}) {
  const c = COPY[locale];
  const rtl = locale === 'he';
  const time = (ms: number): string => ltr(formatTime(ms, locale));
  let headline: string;
  let body: React.ReactNode = null;
  if (report.status === 'in-progress') {
    headline = c.inProgress;
    body = <Text style={[s.detail, rtl && s.rtl]}>{c.inProgressDetail}</Text>;
  } else if (report.status === 'unavailable') {
    headline = c.unavailable;
    body = (
      <Text style={[s.detail, rtl && s.rtl]}>
        {c.unavailableDetail(report.minimumCoveragePercent)}
      </Text>
    );
  } else {
    const {lowEpisodes, ranges, startReading, lowest, morningRise} = report;
    headline = lowEpisodes[0]
      ? c.lows(lowEpisodes.length, time(lowEpisodes[0].startMs))
      : ranges.targetPercent === 100
      ? c.allInRange
      : ranges.lowPercent === 0 && ranges.targetPercent >= 90
      ? c.steady
      : c.noLows(report.thresholds.targetMinMgDl);
    body = (
      <>
        <View style={[s.facts, rtl && s.reverse]}>
          <Fact
            label={
              startReading ? c.start(time(startReading.timestampMs)) : c.noStart
            }
            rtl={rtl}
            value={startReading ? mgDl(startReading.valueMgDl) : '—'}
          />
          <Fact
            label={c.inRange}
            rtl={rtl}
            value={`${Math.round(ranges.targetPercent * 10) / 10}%`}
          />
          <Fact
            label={c.lowest(time(lowest.timestampMs))}
            rtl={rtl}
            value={mgDl(lowest.valueMgDl)}
          />
          {lowEpisodes.length ? (
            <Fact
              label={c.lowTime}
              rtl={rtl}
              value={c.minutes(
                lowEpisodes.reduce((sum, low) => sum + low.durationMinutes, 0),
              )}
            />
          ) : null}
        </View>
        <View style={s.rise} testID="night-report-morning-rise">
          {morningRise ? (
            <>
              <Text style={[s.riseTitle, rtl && s.rtl]}>
                {c.rise}:{' '}
                {ltr(
                  `${morningRise.riseMgDl > 0 ? '+' : ''}${
                    morningRise.riseMgDl
                  } mg/dL`,
                )}
              </Text>
              <Text style={[s.note, rtl && s.rtl]}>
                {c.riseDetail(
                  mgDl(morningRise.lowestMgDl),
                  time(morningRise.lowestAtMs),
                  mgDl(morningRise.morningMedianMgDl),
                )}
              </Text>
            </>
          ) : (
            <Text style={[s.note, rtl && s.rtl]}>{c.noRise}</Text>
          )}
        </View>
      </>
    );
  }
  return (
    <View style={s.card} testID={`night-report-${report.status}`}>
      <View style={[s.header, rtl && s.reverse]}>
        <Text accessibilityRole="header" style={s.title}>
          {c.title}
        </Text>
        <Text style={s.note}>
          {ltr(
            `${formatTime(report.nominalPeriod.startMs, locale)}–${formatTime(
              report.nominalPeriod.endMs,
              locale,
            )}`,
          )}
        </Text>
      </View>
      <Text style={[s.headline, rtl && s.rtl]} testID="night-report-headline">
        {headline}
      </Text>
      <NightSparkline locale={locale} report={report} />
      {body}
      <Text style={[s.note, rtl && s.rtl]}>
        {c.evidence(
          report.validSampleCount,
          report.expectedSampleCount,
          Math.floor(report.coveragePercent),
        )}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderColor: '#D9DEEF',
    borderRadius: 20,
    borderWidth: 1,
    gap: 10,
    marginTop: productUiTokens.spacing.lg,
    padding: 18,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: {color: '#4F609A', fontSize: 14, fontWeight: '700'},
  headline: {
    color: '#253B4C',
    fontSize: 19,
    fontWeight: '700',
    lineHeight: 27,
  },
  detail: {color: '#445869', fontSize: 14, lineHeight: 22},
  note: {color: '#5C6875', fontSize: 12, lineHeight: 18},
  chart: {width: '100%'},
  facts: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  fact: {
    backgroundColor: '#F4F6FC',
    borderRadius: 12,
    flexBasis: '45%',
    flexGrow: 1,
    padding: 10,
  },
  factValue: {
    color: '#253B4C',
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 24,
  },
  rise: {borderTopColor: '#E9EDF3', borderTopWidth: 1, gap: 2, paddingTop: 10},
  riseTitle: {
    color: '#253B4C',
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 22,
  },
  reverse: {flexDirection: 'row-reverse'},
  rtl: {textAlign: 'right', writingDirection: 'rtl'},
});
