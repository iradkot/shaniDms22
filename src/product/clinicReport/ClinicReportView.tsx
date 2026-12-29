import React, {useEffect, useMemo, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {
  CLINIC_REPORT_DAYS,
  CLINIC_REPORT_THRESHOLDS,
  buildClinicReport,
  clinicReportPeriod,
  type ClinicReport,
  type ClinicReportDays,
  type ClinicTimeBlock,
} from '../../modules/clinicReport';
import {
  prepareLoopChangeHistory,
  type LoopChangesDataSource,
  type LoopSettingChange,
  type LoopSettingValue,
} from '../../modules/loopChanges';
import type {
  TrendsDataSource,
  TrendsRangeDistribution,
  TrendsRangeThresholds,
} from '../../modules/trends';
import type {DestinationLocale} from '../destinations';
import {AgpProfileChart} from '../trends/AgpProfileChart';
import {DayRangeSelector} from '../trends/DayRangeSelector';
import {TrendsLoadState} from '../trends/TrendsLoadState';
import {
  formatOffset,
  formatReportDate,
  formatReportRange,
} from '../trends/trendsTime';
import {ProductPage, ProductSection, productUiTokens} from '../ui';
import {glucoseBands, glucoseRangeLabels} from '../ui/glucoseRangeBands';
import {COPY, blockLabel, ltr, questionText} from './clinicReportCopy';
import {printReport, useReportPrinting} from './reportPrinting';

const REPORT_NODE_ID = 'clinic-report-page';
const VISIBLE_CHANGES = 6;

const BAND_COLORS = {
  veryLow: '#C33E46',
  low: '#EE9143',
  target: '#169C79',
  high: '#D7A51F',
  veryHigh: '#9266CB',
} as const;

type LoadState =
  | {readonly kind: 'loading'}
  | {readonly kind: 'error'}
  | {readonly kind: 'ready'; readonly report: ClinicReport};

export interface ClinicReportViewProps {
  readonly locale: DestinationLocale;
  readonly dataSource: TrendsDataSource;
  /** Optional: without it the report says settings history is unavailable. */
  readonly settingsChanges?: Pick<LoopChangesDataSource, 'loadChanges'>;
  /** Only disclosed when it differs from the fixed clinic ranges. */
  readonly appThresholds?: TrendsRangeThresholds;
  readonly now?: () => number;
  readonly timeZoneOffsetMinutes?: number;
}

const systemNow = (): number => Date.now();

const count = (value: number): string => value.toLocaleString('en-US');

const oneDecimal = (value: number): string => String(Number(value.toFixed(1)));

const Tile = ({
  label,
  value,
  unit,
  note,
  rtl,
  warning = false,
  testID,
}: {
  readonly label: string;
  readonly value: string;
  readonly unit?: string;
  readonly note: string;
  readonly rtl: boolean;
  readonly warning?: boolean;
  readonly testID: string;
}) => (
  <View style={[styles.tile, warning && styles.tileWarning]} testID={testID}>
    <Text style={[styles.tileLabel, rtl && styles.rtlText]}>{label}</Text>
    <View style={[styles.tileValueRow, rtl && styles.tileValueRowRtl]}>
      <Text style={styles.tileValue}>{value}</Text>
      {unit ? <Text style={styles.tileUnit}>{unit}</Text> : null}
    </View>
    <Text style={[styles.note, rtl && styles.rtlText]}>{note}</Text>
  </View>
);

const RangeBar = ({
  ranges,
  locale,
}: {
  readonly ranges: TrendsRangeDistribution;
  readonly locale: DestinationLocale;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const bands = glucoseBands(ranges, BAND_COLORS);
  const labels = glucoseRangeLabels(CLINIC_REPORT_THRESHOLDS);
  return (
    <>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={bands
          .map(
            band =>
              `${copy[band.label]} ${labels[band.label]}: ${oneDecimal(
                band.percent,
              )}%`,
          )
          .join('. ')}
        style={styles.bar}
        testID="clinic-report-range-bar">
        {bands
          .filter(band => band.percent > 0)
          .map(band => (
            <View
              key={band.label}
              style={[
                styles.barSegment,
                {backgroundColor: band.color, flexGrow: band.percent},
              ]}
            />
          ))}
      </View>
      {bands.map(band => (
        <View
          key={band.label}
          style={[styles.bandRow, rtl && styles.rowReverse]}
          testID={`clinic-report-band-${band.label}`}>
          <View style={[styles.swatch, {backgroundColor: band.color}]} />
          <Text style={[styles.bandLabel, rtl && styles.rtlText]}>
            {copy[band.label]}
          </Text>
          <Text style={styles.bandRange}>{ltr(labels[band.label])}</Text>
          <Text style={styles.bandValue}>{oneDecimal(band.percent)}%</Text>
        </View>
      ))}
    </>
  );
};

const PatternCard = ({
  blocks,
  color,
  empty,
  locale,
  testID,
  title,
}: {
  readonly blocks: readonly ClinicTimeBlock[];
  readonly color: string;
  readonly empty: string;
  readonly locale: DestinationLocale;
  readonly testID: string;
  readonly title: string;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  return (
    <View style={[styles.card, styles.patternCard]} testID={testID}>
      <Text style={[styles.cardTitle, rtl && styles.rtlText]}>{title}</Text>
      {blocks.length === 0 ? (
        <Text style={[styles.note, rtl && styles.rtlText]}>{empty}</Text>
      ) : (
        blocks.map(block => (
          <View key={block.startHour} style={styles.block}>
            <View style={[styles.blockHeader, rtl && styles.rowReverse]}>
              <Text style={styles.blockTime}>{blockLabel(block)}</Text>
              <Text style={[styles.blockPercent, rtl && styles.rtlText]}>
                {ltr(`${oneDecimal(block.percent)}%`)} {copy.ofReadings}
              </Text>
            </View>
            <View style={[styles.track, rtl && styles.rowReverse]}>
              <View
                style={[
                  styles.trackFill,
                  {backgroundColor: color, width: `${block.percent}%`},
                ]}
              />
            </View>
            <Text style={[styles.note, rtl && styles.rtlText]}>
              {copy.blockDays(block)}
            </Text>
          </View>
        ))
      )}
    </View>
  );
};

/** Schedules stay in the Loop changes view; one line cannot show them fairly. */
const shortValue = (
  value: LoopSettingValue | undefined,
): string | undefined => {
  if (value === undefined || value.kind === 'schedule') {
    return undefined;
  }
  if (value.kind === 'text') {
    return value.value;
  }
  const unit = value.unit === 'other' ? value.customUnit : value.unit;
  return `${value.value}${unit ? ` ${unit}` : ''}`;
};

const SettingsChanges = ({
  changes,
  locale,
  offset,
}: {
  readonly changes: readonly LoopSettingChange[] | undefined;
  readonly locale: DestinationLocale;
  readonly offset: number;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  if (changes === undefined || changes.length === 0) {
    return (
      <Text style={[styles.body, rtl && styles.rtlText]}>
        {changes === undefined ? copy.settingsUnavailable : copy.settingsNone}
      </Text>
    );
  }
  return (
    <>
      {changes.slice(0, VISIBLE_CHANGES).map((change, index) => {
        const previous = shortValue(change.previousValue);
        const next = shortValue(change.nextValue);
        return (
          <View
            key={change.id}
            style={[
              styles.change,
              index > 0 && styles.divided,
              rtl && styles.rowReverse,
            ]}
            testID={`clinic-report-change-${change.id}`}>
            <Text style={[styles.changeDate, rtl && styles.rtlText]}>
              {formatReportDate(change.changedAtMs, locale, offset)}
            </Text>
            <View style={styles.flex}>
              <Text style={[styles.changeTitle, rtl && styles.rtlText]}>
                {copy.kinds[change.kind]}
              </Text>
              <Text style={[styles.note, rtl && styles.rtlText]}>
                {change.summary}
              </Text>
            </View>
            {previous !== undefined && next !== undefined ? (
              <Text style={styles.changeValue}>
                {ltr(`${previous} → ${next}`)}
              </Text>
            ) : null}
          </View>
        );
      })}
      {changes.length > VISIBLE_CHANGES ? (
        <Text style={[styles.note, styles.more, rtl && styles.rtlText]}>
          {copy.more(changes.length - VISIBLE_CHANGES)}
        </Text>
      ) : null}
    </>
  );
};

const ReportPage = ({
  report,
  locale,
  appThresholds,
}: {
  readonly report: ClinicReport;
  readonly locale: DestinationLocale;
  readonly appThresholds: TrendsRangeThresholds | undefined;
}) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const {overview, days} = report;
  const offset = overview.timeZoneOffsetMinutes;
  const appRange =
    appThresholds &&
    (appThresholds.targetMinMgDl !== CLINIC_REPORT_THRESHOLDS.targetMinMgDl ||
      appThresholds.targetMaxMgDl !== CLINIC_REPORT_THRESHOLDS.targetMaxMgDl)
      ? `${appThresholds.targetMinMgDl}–${appThresholds.targetMaxMgDl}`
      : undefined;
  const metric = (value: number | undefined, suffix = ''): string =>
    value === undefined ? '—' : `${oneDecimal(value)}${suffix}`;

  return (
    <View nativeID={REPORT_NODE_ID} testID="clinic-report-page">
      <View style={styles.period} testID="clinic-report-card-period">
        <Text
          accessibilityRole="header"
          style={[styles.reportTitle, rtl && styles.rtlText]}>
          {copy.title}
        </Text>
        <Text style={[styles.periodTitle, rtl && styles.rtlText]}>
          {copy.periodTitle(days)} ·{' '}
          {formatReportRange(
            {
              startMs: overview.period.startMs,
              // The end bound is exclusive midnight; print the last day itself.
              endMs: overview.period.endMs - 1,
            },
            locale,
            offset,
          )}
        </Text>
        <Text style={[styles.body, rtl && styles.rtlText]}>
          {copy.coverageLine(
            Number(oneDecimal(overview.coveragePercent)),
            overview.daysWithData,
            days,
          )}
        </Text>
      </View>
      {report.lowCoverage ? (
        <Text
          style={[styles.caveat, rtl && styles.rtlText]}
          testID="clinic-report-card-coverage-caveat">
          {overview.validSampleCount === 0
            ? copy.noData
            : copy.lowCoverage(Number(oneDecimal(overview.coveragePercent)))}
        </Text>
      ) : null}

      {overview.ranges ? (
        <>
          <ProductSection locale={locale} title={copy.headline}>
            <View style={[styles.tiles, rtl && styles.rowReverse]}>
              <Tile
                label={copy.tir}
                note={copy.tirNote}
                rtl={rtl}
                testID="clinic-report-card-tir"
                value={metric(overview.ranges.targetPercent, '%')}
              />
              <Tile
                label={copy.mean}
                note=" "
                rtl={rtl}
                testID="clinic-report-card-mean"
                unit="mg/dL"
                value={
                  overview.meanGlucoseMgDl === undefined
                    ? '—'
                    : String(Math.round(overview.meanGlucoseMgDl))
                }
              />
              <Tile
                label={copy.gmi}
                note={
                  overview.gmiPercent === undefined
                    ? copy.gmiUnavailable
                    : copy.gmiNote
                }
                rtl={rtl}
                testID="clinic-report-card-gmi"
                value={metric(overview.gmiPercent, '%')}
              />
              <Tile
                label={copy.cv}
                note={copy.cvNote}
                rtl={rtl}
                testID="clinic-report-card-cv"
                value={metric(overview.coefficientOfVariationPercent, '%')}
              />
              <Tile
                label={copy.coverage}
                note={copy.readings(
                  count(overview.validSampleCount),
                  count(overview.expectedSampleCount),
                )}
                rtl={rtl}
                testID="clinic-report-card-coverage"
                value={metric(overview.coveragePercent, '%')}
                warning={report.lowCoverage}
              />
              <Tile
                label={copy.daysWithData}
                note={copy.ofDays(days)}
                rtl={rtl}
                testID="clinic-report-card-days"
                value={String(overview.daysWithData)}
              />
            </View>
          </ProductSection>

          <ProductSection locale={locale} title={copy.ranges}>
            <View style={styles.card} testID="clinic-report-card-ranges">
              <RangeBar locale={locale} ranges={overview.ranges} />
              <Text style={[styles.note, styles.more, rtl && styles.rtlText]}>
                {copy.rangesNote}
                {appRange ? ` ${copy.otherRange(appRange)}` : ''}
              </Text>
            </View>
          </ProductSection>

          <ProductSection locale={locale} title={copy.agp}>
            <AgpProfileChart
              locale={locale}
              profile={report.agp}
              thresholds={CLINIC_REPORT_THRESHOLDS}
            />
          </ProductSection>

          <ProductSection locale={locale} title={copy.patterns}>
            <View style={[styles.patterns, rtl && styles.rowReverse]}>
              <PatternCard
                blocks={report.lowBlocks}
                color={BAND_COLORS.veryLow}
                empty={copy.noLows}
                locale={locale}
                testID="clinic-report-card-lows"
                title={copy.lowsTitle}
              />
              <PatternCard
                blocks={report.highBlocks}
                color={BAND_COLORS.high}
                empty={copy.noHighs}
                locale={locale}
                testID="clinic-report-card-highs"
                title={copy.highsTitle}
              />
            </View>
          </ProductSection>
        </>
      ) : null}

      <ProductSection locale={locale} title={copy.settings}>
        <View style={styles.card} testID="clinic-report-card-settings">
          <SettingsChanges
            changes={report.settingsChanges}
            locale={locale}
            offset={offset}
          />
        </View>
      </ProductSection>

      {report.questions.length > 0 ? (
        <ProductSection locale={locale} title={copy.questions}>
          <View
            style={[styles.card, styles.questionCard]}
            testID="clinic-report-card-questions">
            {report.questions.map((question, index) => (
              <View
                key={question.kind}
                style={[styles.question, rtl && styles.rowReverse]}
                testID={`clinic-report-question-${question.kind}`}>
                <Text style={styles.questionNumber}>{index + 1}</Text>
                <Text style={[styles.questionText, rtl && styles.rtlText]}>
                  {questionText(question, locale)}
                </Text>
              </View>
            ))}
          </View>
        </ProductSection>
      ) : null}
      <Text style={[styles.note, styles.footer, rtl && styles.rtlText]}>
        {copy.footer(formatOffset(offset))}
      </Text>
    </View>
  );
};

export const ClinicReportView = ({
  locale,
  dataSource,
  settingsChanges,
  appThresholds,
  now = systemNow,
  timeZoneOffsetMinutes = -new Date().getTimezoneOffset(),
}: ClinicReportViewProps) => {
  const copy = COPY[locale];
  const rtl = locale === 'he';
  const [days, setDays] = useState<ClinicReportDays>(14);
  const [reload, setReload] = useState(0);
  const [state, setState] = useState<LoadState>({kind: 'loading'});
  const period = useMemo(
    () => clinicReportPeriod(now(), days, timeZoneOffsetMinutes),
    [days, now, timeZoneOffsetMinutes],
  );
  useReportPrinting(REPORT_NODE_ID);

  useEffect(() => {
    let active = true;
    setState({kind: 'loading'});
    // Settings history is optional context: losing it must not lose the report.
    const loadChanges = async (): Promise<
      readonly LoopSettingChange[] | undefined
    > => {
      try {
        const changes = await settingsChanges?.loadChanges(period);
        return changes && prepareLoopChangeHistory({changes, period}).changes;
      } catch {
        return undefined;
      }
    };
    Promise.all([dataSource.loadGlucoseSamples(period), loadChanges()])
      .then(([samples, changes]) => {
        if (active) {
          setState({
            kind: 'ready',
            report: buildClinicReport({
              days,
              period,
              samples,
              timeZoneOffsetMinutes,
              ...(changes === undefined ? {} : {settingsChanges: changes}),
            }),
          });
        }
      })
      .catch(() => {
        if (active) {
          setState({kind: 'error'});
        }
      });
    return () => {
      active = false;
    };
  }, [
    dataSource,
    days,
    period,
    reload,
    settingsChanges,
    timeZoneOffsetMinutes,
  ]);

  return (
    <ProductPage
      header={
        <View style={styles.controls}>
          <Text style={[styles.body, rtl && styles.rtlText]}>
            {copy.subtitle}
          </Text>
          <DayRangeSelector
            daysLabel={copy.days}
            onSelect={setDays}
            options={CLINIC_REPORT_DAYS}
            rtl={rtl}
            segmented
            selected={days}
            testIDPrefix="clinic-report-days"
          />
          {printReport && state.kind === 'ready' ? (
            <Pressable
              accessibilityRole="button"
              onPress={printReport}
              style={({pressed}) => [
                styles.printButton,
                pressed && styles.pressed,
              ]}
              testID="clinic-report-print">
              <Text style={[styles.printText, rtl && styles.printTextRtl]}>
                {copy.print}
              </Text>
            </Pressable>
          ) : null}
        </View>
      }
      locale={locale}
      subtitle={copy.subtitle}
      testID="clinic-report-view"
      title={copy.title}>
      {state.kind === 'ready' ? (
        <ReportPage
          appThresholds={appThresholds}
          locale={locale}
          report={state.report}
        />
      ) : (
        <TrendsLoadState
          copy={copy}
          onRetry={() => setReload(value => value + 1)}
          rtl={rtl}
          state={state}
          testIDPrefix="clinic-report"
        />
      )}
    </ProductPage>
  );
};

const {colors, radii, spacing} = productUiTokens;

const styles = StyleSheet.create({
  rtlText: {textAlign: 'right', writingDirection: 'rtl'},
  rowReverse: {flexDirection: 'row-reverse'},
  flex: {flex: 1},
  pressed: {opacity: productUiTokens.opacity.pressed},
  controls: {gap: spacing.md, marginBottom: spacing.xl},
  printButton: {
    alignItems: 'center',
    borderColor: colors.action,
    borderRadius: radii.pill,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: spacing.xl,
  },
  printText: {color: colors.action, fontSize: 15, fontWeight: '700'},
  printTextRtl: {writingDirection: 'rtl'},
  period: {gap: spacing.xs},
  reportTitle: {
    color: colors.text,
    fontSize: 25,
    fontWeight: '700',
    lineHeight: 32,
  },
  periodTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 22,
  },
  body: {color: colors.textMuted, fontSize: 14, lineHeight: 20},
  note: {color: colors.textMuted, fontSize: 12, lineHeight: 18},
  caveat: {
    backgroundColor: '#FFF7ED',
    borderColor: '#FDBA74',
    borderRadius: radii.card,
    borderWidth: 1,
    color: '#9A3412',
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
    marginTop: spacing.md,
    padding: spacing.lg,
  },
  tiles: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  tile: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radii.card,
    borderWidth: 1,
    // Two across on a phone, three across on a tablet, desktop or A4 page.
    flexBasis: '30%',
    flexGrow: 1,
    minWidth: 160,
    padding: spacing.md,
  },
  tileWarning: {borderColor: '#FDBA74'},
  tileLabel: {color: colors.textMuted, fontSize: 13, fontWeight: '600'},
  tileValueRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: 5,
    marginVertical: 2,
  },
  tileValueRowRtl: {justifyContent: 'flex-end'},
  tileValue: {color: colors.text, fontSize: 25, fontWeight: '700'},
  tileUnit: {color: colors.textMuted, fontSize: 13},
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radii.card,
    borderWidth: 1,
    padding: spacing.lg,
  },
  cardTitle: {color: colors.text, fontSize: 15, fontWeight: '700'},
  bar: {
    borderRadius: 8,
    direction: 'ltr',
    flexDirection: 'row',
    gap: 2,
    height: 28,
    marginBottom: spacing.md,
    overflow: 'hidden',
  },
  barSegment: {flexBasis: 0, minWidth: 3},
  bandRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 28,
  },
  swatch: {borderRadius: 3, height: 12, width: 12},
  bandLabel: {color: colors.text, flex: 1, fontSize: 14},
  bandRange: {color: colors.textMuted, fontSize: 13},
  bandValue: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
    minWidth: 58,
    textAlign: 'right',
  },
  patterns: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md},
  patternCard: {flexBasis: 280, flexGrow: 1},
  block: {marginTop: spacing.md},
  blockHeader: {
    alignItems: 'baseline',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  blockTime: {color: colors.text, fontSize: 17, fontWeight: '700'},
  blockPercent: {color: colors.text, fontSize: 13, fontWeight: '600'},
  track: {
    backgroundColor: '#EDF1F5',
    borderRadius: 4,
    flexDirection: 'row',
    height: 8,
    marginVertical: 6,
    overflow: 'hidden',
  },
  trackFill: {borderRadius: 4, minWidth: 3},
  change: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  divided: {borderTopColor: colors.border, borderTopWidth: 1},
  changeDate: {color: colors.textMuted, fontSize: 13, width: 92},
  changeTitle: {color: colors.text, fontSize: 14, fontWeight: '700'},
  changeValue: {color: colors.text, fontSize: 13, fontWeight: '600'},
  more: {marginTop: spacing.sm},
  questionCard: {backgroundColor: colors.surfaceInfo, gap: spacing.md},
  question: {flexDirection: 'row', gap: spacing.md},
  questionNumber: {
    color: colors.action,
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
    minWidth: 14,
    textAlign: 'center',
  },
  questionText: {color: colors.text, flex: 1, fontSize: 15, lineHeight: 22},
  footer: {marginTop: spacing.xl},
});
