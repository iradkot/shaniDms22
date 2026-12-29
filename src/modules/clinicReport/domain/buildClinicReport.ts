import {roundTo} from '../../shared/roundTo';
import {
  prepareLoopChangeHistory,
  type LoopSettingChange,
} from '../../loopChanges';
import {
  DEFAULT_DAILY_CGM_INTERVAL_MS,
  buildAgpProfile,
  buildTrendsOverview,
  type AgpProfile,
  type TrendsGlucoseSample,
  type TrendsOverview,
  type TrendsPeriod,
  type TrendsRangeThresholds,
} from '../../trends';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const CLINIC_REPORT_DAYS = [14, 30, 90] as const;
export type ClinicReportDays = (typeof CLINIC_REPORT_DAYS)[number];

/** Consensus CGM bands, fixed so two reports always measure the same thing. */
export const CLINIC_REPORT_THRESHOLDS: TrendsRangeThresholds = {
  veryLowMaxMgDl: 54,
  targetMinMgDl: 70,
  targetMaxMgDl: 180,
  highMaxMgDl: 250,
};

export const CLINIC_BLOCK_HOURS = 4;
const BLOCK_COUNT = 24 / CLINIC_BLOCK_HOURS;
const TOP_BLOCKS = 2;
const MAX_QUESTIONS = 3;
/** A block seen on fewer days than this is too thin to call a pattern. */
export const MINIMUM_PATTERN_DAYS = 3;
const LOW_RECURRENCE_SHARE = 0.2;
const HIGH_RECURRENCE_SHARE = 0.4;
const HIGH_MINIMUM_PERCENT = 25;
/** Commonly used CV reference; presented as a reference, never as a grade. */
export const CV_REFERENCE_PERCENT = 36;

export interface ClinicTimeBlock {
  readonly startHour: number;
  readonly endHour: number;
  /** Share of the block's own readings, not of the whole day. */
  readonly percent: number;
  /** Local days with at least one matching reading in this block. */
  readonly daysAffected: number;
  /** Local days with any reading in this block. */
  readonly daysWithReadings: number;
}

export type ClinicQuestion =
  | {readonly kind: 'data-gaps'; readonly coveragePercent: number}
  | {readonly kind: 'recurring-lows'; readonly block: ClinicTimeBlock}
  | {readonly kind: 'recurring-highs'; readonly block: ClinicTimeBlock}
  | {readonly kind: 'settings-changes'; readonly count: number}
  | {readonly kind: 'variability'; readonly cvPercent: number}
  | {readonly kind: 'open-focus'};

export interface ClinicReport {
  readonly days: ClinicReportDays;
  /** The composite GRI score is deliberately left out of this report. */
  readonly overview: Omit<TrendsOverview, 'gri'>;
  readonly agp: AgpProfile;
  readonly lowCoverage: boolean;
  readonly lowBlocks: readonly ClinicTimeBlock[];
  readonly highBlocks: readonly ClinicTimeBlock[];
  /** Undefined means "not supplied", which differs from "none recorded". */
  readonly settingsChanges: readonly LoopSettingChange[] | undefined;
  readonly questions: readonly ClinicQuestion[];
}

export interface BuildClinicReportInput {
  readonly days: ClinicReportDays;
  readonly period: TrendsPeriod;
  readonly timeZoneOffsetMinutes: number;
  readonly samples: readonly TrendsGlucoseSample[];
  readonly expectedSampleIntervalMs?: number;
  readonly settingsChanges?: readonly LoopSettingChange[];
}

/**
 * Whole local calendar days ending at the most recent local midnight, so that
 * "5 of 14 nights" really counts fourteen nights and never a partial today.
 */
export const clinicReportPeriod = (
  nowMs: number,
  days: ClinicReportDays,
  timeZoneOffsetMinutes: number,
): TrendsPeriod => {
  const offsetMs = timeZoneOffsetMinutes * MINUTE_MS;
  const endMs = Math.floor((nowMs + offsetMs) / DAY_MS) * DAY_MS - offsetMs;
  return {startMs: endMs - days * DAY_MS, endMs};
};

const rankedBlocks = (
  agp: AgpProfile,
  matches: (valueMgDl: number) => boolean,
): readonly ClinicTimeBlock[] => {
  const totals = Array.from({length: BLOCK_COUNT}, () => ({
    readings: 0,
    matching: 0,
    daysAffected: 0,
    daysWithReadings: 0,
  }));
  agp.dailyProfiles.forEach(day => {
    const seen = new Set<number>();
    const affected = new Set<number>();
    day.points.forEach(point => {
      const index = Math.floor(point.minuteOfDay / (CLINIC_BLOCK_HOURS * 60));
      const total = totals[index]!;
      total.readings += 1;
      seen.add(index);
      if (matches(point.valueMgDl)) {
        total.matching += 1;
        affected.add(index);
      }
    });
    seen.forEach(index => (totals[index]!.daysWithReadings += 1));
    affected.forEach(index => (totals[index]!.daysAffected += 1));
  });
  return totals
    .map((total, index) => ({
      share: total.readings === 0 ? 0 : total.matching / total.readings,
      block: {
        startHour: index * CLINIC_BLOCK_HOURS,
        endHour: (index + 1) * CLINIC_BLOCK_HOURS,
        percent:
          total.readings === 0
            ? 0
            : roundTo((total.matching / total.readings) * 100, 1),
        daysAffected: total.daysAffected,
        daysWithReadings: total.daysWithReadings,
      },
    }))
    .filter(
      ({share, block}) =>
        share > 0 && block.daysWithReadings >= MINIMUM_PATTERN_DAYS,
    )
    .sort(
      (left, right) =>
        right.share - left.share ||
        right.block.daysAffected - left.block.daysAffected ||
        left.block.startHour - right.block.startHour,
    )
    .slice(0, TOP_BLOCKS)
    .map(({block}) => block);
};

const recurs = (block: ClinicTimeBlock, minimumShare: number): boolean =>
  block.daysAffected >= MINIMUM_PATTERN_DAYS &&
  block.daysAffected / block.daysWithReadings >= minimumShare;

/** Fixed order and fixed rules: the same findings always ask the same things. */
const selectQuestions = (
  report: Omit<ClinicReport, 'questions'>,
): readonly ClinicQuestion[] => {
  const {overview, lowCoverage, lowBlocks, highBlocks, settingsChanges} =
    report;
  if (overview.validSampleCount === 0) {
    return [];
  }
  const questions: ClinicQuestion[] = [];
  if (lowCoverage) {
    questions.push({
      kind: 'data-gaps',
      coveragePercent: roundTo(overview.coveragePercent, 1),
    });
  }
  const low = lowBlocks.find(block => recurs(block, LOW_RECURRENCE_SHARE));
  if (low) {
    questions.push({kind: 'recurring-lows', block: low});
  }
  const high = highBlocks.find(
    block =>
      block.percent >= HIGH_MINIMUM_PERCENT &&
      recurs(block, HIGH_RECURRENCE_SHARE),
  );
  if (high) {
    questions.push({kind: 'recurring-highs', block: high});
  }
  if (settingsChanges !== undefined && settingsChanges.length > 0) {
    questions.push({kind: 'settings-changes', count: settingsChanges.length});
  }
  const cvPercent = overview.coefficientOfVariationPercent;
  if (cvPercent !== undefined && cvPercent > CV_REFERENCE_PERCENT) {
    questions.push({kind: 'variability', cvPercent: roundTo(cvPercent, 1)});
  }
  return questions.length === 0
    ? [{kind: 'open-focus'}]
    : questions.slice(0, MAX_QUESTIONS);
};

export const buildClinicReport = (
  input: BuildClinicReportInput,
): ClinicReport => {
  const shared = {
    period: input.period,
    samples: input.samples,
    timeZoneOffsetMinutes: input.timeZoneOffsetMinutes,
    expectedSampleIntervalMs:
      input.expectedSampleIntervalMs ?? DEFAULT_DAILY_CGM_INTERVAL_MS,
  };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const {gri: _gri, ...overview} = buildTrendsOverview({
    ...shared,
    thresholds: CLINIC_REPORT_THRESHOLDS,
  });
  const agp = buildAgpProfile(shared);
  const report = {
    days: input.days,
    overview,
    agp,
    lowCoverage: overview.coverageQuality !== 'adequate',
    lowBlocks: rankedBlocks(
      agp,
      value => value < CLINIC_REPORT_THRESHOLDS.targetMinMgDl,
    ),
    highBlocks: rankedBlocks(
      agp,
      value => value > CLINIC_REPORT_THRESHOLDS.targetMaxMgDl,
    ),
    settingsChanges:
      input.settingsChanges === undefined
        ? undefined
        : prepareLoopChangeHistory({
            period: input.period,
            changes: input.settingsChanges,
          }).changes,
  };
  return {...report, questions: selectQuestions(report)};
};
