import type {JournalWorkspace} from '../../modules/journal';
import type {RecordedTreatmentRange} from '../../services/insulin/createRecordedInsulinDataSource';
import {
  buildRecordedInsulinSummary,
  getFinalizedTreatmentInsulinUnits,
} from '../../services/insulin/recordedInsulin';
import {
  buildTherapyContextSnapshot,
  type BuildTherapyContextSnapshotInput,
  type TherapyModeChange,
  type TherapyTreatmentFact,
  type TrendsRangeThresholds,
} from '../../modules/trends';

import {
  eventTimestamp,
  finiteNumber,
  isRecord,
  timestampMs,
  type UnknownRecord,
} from './eventFields';
const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const recordText = (record: UnknownRecord): string =>
  [
    record.loopMode,
    record.mode,
    record.eventType,
    record.notes,
    record.profile,
    record.app,
    record.enteredBy,
  ]
    .map(text)
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('en-US');

/** Only explicit Open/Closed Loop labels are accepted as reliable state. */
export const classifyExplicitNightscoutAidMode = (
  record: UnknownRecord,
): TherapyModeChange['mode'] | undefined => {
  const rawMode = text(record.loopMode || record.mode)
    .toLocaleLowerCase('en-US')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (rawMode === 'closed loop' || rawMode === 'closed') {
    return 'closed-loop';
  }
  if (rawMode === 'open loop' || rawMode === 'open') {
    return 'open-loop';
  }
  const combined = recordText(record);
  if (
    /\bclosed[ _-]?loop\b/.test(combined) ||
    combined.includes('לולאה סגורה')
  ) {
    return 'closed-loop';
  }
  if (/\bopen[ _-]?loop\b/.test(combined) || combined.includes('לולאה פתוחה')) {
    return 'open-loop';
  }
  return undefined;
};

export interface ProjectedNightscoutTherapyContext {
  readonly treatments: readonly TherapyTreatmentFact[];
  readonly modeChanges: readonly TherapyModeChange[];
}

export const projectNightscoutTherapyContext = (
  values: readonly unknown[],
  observedAtMs = Date.now(),
): ProjectedNightscoutTherapyContext => {
  const treatments: TherapyTreatmentFact[] = [];
  const modeChanges: TherapyModeChange[] = [];
  values.forEach(value => {
    if (!isRecord(value)) {
      return;
    }
    const timestamp =
      eventTimestamp(value) ?? timestampMs(value.userCreatedDate);
    if (timestamp === undefined) {
      return;
    }
    const insulin = getFinalizedTreatmentInsulinUnits(value, observedAtMs);
    const carbs = finiteNumber(value.carbs);
    if (
      (insulin !== undefined && insulin >= 0) ||
      (carbs !== undefined && carbs >= 0)
    ) {
      treatments.push({
        timestampMs: timestamp,
        ...(insulin === undefined ? {} : {insulinUnits: insulin}),
        ...(carbs === undefined ? {} : {carbohydrateGrams: carbs}),
      });
    }
    const mode = classifyExplicitNightscoutAidMode(value);
    if (mode !== undefined) {
      modeChanges.push({timestampMs: timestamp, mode});
    }
  });
  return {treatments, modeChanges};
};

/** Preserve the actual observation time and the same journal window on both platforms. */
export const buildNightscoutTherapyContext = ({
  period,
  treatmentRange,
  glucoseSamples,
  sourceReliability,
  journal,
  thresholds,
}: Pick<
  BuildTherapyContextSnapshotInput,
  'period' | 'glucoseSamples' | 'sourceReliability'
> & {
  treatmentRange: RecordedTreatmentRange;
  journal: JournalWorkspace | undefined;
  thresholds:
    | Pick<TrendsRangeThresholds, 'targetMinMgDl' | 'targetMaxMgDl'>
    | undefined;
}) => {
  if (
    treatmentRange.freshness.kind !== 'fresh' ||
    treatmentRange.complete === false
  ) {
    throw new Error(
      'Therapy Context requires fresh, complete treatment history.',
    );
  }
  const projected = projectNightscoutTherapyContext(
    treatmentRange.records,
    treatmentRange.freshness.fetchedAtMs,
  );
  const timeRange = {
    fromInclusive: period.startMs,
    toExclusive: period.endMs,
  };
  const meals = journal?.meals.getListSnapshot({timeRange}).items ?? [];
  const activities =
    journal?.activities.getListSnapshot({timeRange}).items ?? [];
  return buildTherapyContextSnapshot({
    period,
    glucoseSamples,
    sourceReliability,
    ...projected,
    recordedInsulin: buildRecordedInsulinSummary(
      treatmentRange.records,
      period,
      treatmentRange.freshness.fetchedAtMs,
    ),
    mealStartedAtMs: meals.map(meal => meal.mealStart),
    activities: activities.map(activity => ({
      startedAtMs: activity.startedAt,
      ...(activity.endedAt === undefined ? {} : {endedAtMs: activity.endedAt}),
    })),
    timeZoneOffsetMinutes: -new Date().getTimezoneOffset(),
    ...(thresholds === undefined
      ? {}
      : {
          targetMinMgDl: thresholds.targetMinMgDl,
          targetMaxMgDl: thresholds.targetMaxMgDl,
        }),
  });
};
