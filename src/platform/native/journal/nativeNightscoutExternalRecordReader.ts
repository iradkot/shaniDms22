import {getRecordedBolusUnits} from '../../../services/insulin/recordedInsulin';
import {
  eventTimestamp,
  finiteNumber,
  isRecord,
  optionalText,
  timestampMs,
  type UnknownRecord,
} from '../../nightscout/eventFields';
import {fetchTreatmentsForDateRangeUncached} from '../../../api/apiRequests';
import {getNightscoutBaseUrl} from '../../../api/shaniNightscoutInstances';
import {
  JOURNAL_ERROR_CODES,
  areExactExternalDuplicates,
  decodeExternalRecordPayload,
  journalError,
  journalOk,
  toExternalRecordReference,
} from '../../../modules/journal';
import {
  deriveWorkspaceIdentity,
  sha1WorkspaceIdentityDigest,
} from '../../../modules/workspaces';
import type {
  ActivityExternalCandidate,
  FindActivityLinkCandidatesInput,
  FindMealLinkCandidatesInput,
  JournalExternalRecordReader,
  JournalResult,
  JournalWorkspaceScope,
  MealExternalCandidate,
  NightscoutSourceId,
  ReadLinkedExternalRecordInput,
  ReadLinkedExternalRecordResult,
} from '../../../modules/journal';

const DEFAULT_WINDOW_MS = 3 * 60 * 60 * 1000;
const LINK_REFRESH_WINDOW_MS = 5 * 60 * 1000;
const MAX_ACTIVITY_DURATION_MINUTES = 7 * 24 * 60;

export interface NightscoutCandidateWindow {
  readonly startMs: number;
  readonly endMs: number;
}

export type NightscoutTreatmentLoader = (
  window: NightscoutCandidateWindow,
) => Promise<unknown>;

export interface NativeNightscoutExternalRecordReaderDependencies {
  readonly loadTreatments?: NightscoutTreatmentLoader;
  readonly assertActiveScope?: (scope: JournalWorkspaceScope) => void;
}

const entryTimestamp = (record: UnknownRecord): number | undefined =>
  timestampMs(record.userCreatedDate) ??
  timestampMs(record.created_at) ??
  timestampMs(record.createdAt);

const inWindow = (timestamp: number, window: NightscoutCandidateWindow) =>
  timestamp >= window.startMs && timestamp <= window.endMs;

const reasonFor = (timestamp: number, referenceMs: number): string => {
  const deltaMinutes = Math.round((timestamp - referenceMs) / 60_000);
  const sign = deltaMinutes > 0 ? '+' : '';
  return `Nightscout · Δ ${sign}${deltaMinutes} min`;
};

const recordReference = (
  value: UnknownRecord,
  sourceId: NightscoutSourceId,
) => {
  const decoded = decodeExternalRecordPayload(value, sourceId);
  if (!decoded.ok || decoded.value.identityStatus === 'unidentified') {
    return undefined;
  }
  const reference = toExternalRecordReference(decoded.value);
  return reference.ok ? reference.value : undefined;
};

const uniqueByRecordIdentity = <
  TCandidate extends MealExternalCandidate | ActivityExternalCandidate,
>(
  candidates: readonly TCandidate[],
): readonly TCandidate[] => {
  const seen = new Set<string>();
  return candidates.filter(candidate => {
    const key = candidate.record.recordKey as string;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

const sortByReference = <
  TCandidate extends MealExternalCandidate | ActivityExternalCandidate,
>(
  candidates: readonly TCandidate[],
  referenceMs: number,
  timestampFor: (candidate: TCandidate) => number,
): readonly TCandidate[] =>
  [...candidates].sort((left, right) => {
    const leftTimestamp = timestampFor(left);
    const rightTimestamp = timestampFor(right);
    return (
      Math.abs(leftTimestamp - referenceMs) -
        Math.abs(rightTimestamp - referenceMs) ||
      leftTimestamp - rightTimestamp ||
      String(left.record.recordKey).localeCompare(
        String(right.record.recordKey),
      )
    );
  });

const candidateFacts = (
  value: unknown,
  sourceId: NightscoutSourceId,
  window: NightscoutCandidateWindow,
  referenceMs: number,
) => {
  if (!isRecord(value)) {
    return undefined;
  }
  const timestamp = eventTimestamp(value);
  if (timestamp === undefined || !inWindow(timestamp, window)) {
    return undefined;
  }
  const record = recordReference(value, sourceId);
  if (!record) {
    return undefined;
  }
  const eventType = optionalText(value.eventType);
  const enteredBy = optionalText(value.enteredBy);
  const externalEntryTime = entryTimestamp(value);
  return {
    value,
    timestamp,
    source: {record, reason: reasonFor(timestamp, referenceMs)},
    metadata: {
      ...(eventType === undefined ? {} : {eventType}),
      ...(enteredBy === undefined ? {} : {enteredBy}),
    },
    entryTime: externalEntryTime === undefined ? {} : {externalEntryTime},
  };
};

const supportingTreatment = ({
  value,
  timestamp,
  source,
  metadata,
  entryTime,
}: NonNullable<ReturnType<typeof candidateFacts>>):
  | Extract<MealExternalCandidate, {kind: 'treatment'}>
  | undefined => {
  // A basal can also carry deliveredUnits. Keep the journal's untyped insulin records.
  if (value.insulin == null && !/bolus/i.test(metadata.eventType ?? '')) {
    return undefined;
  }
  const insulinUnits = getRecordedBolusUnits(value);
  if (insulinUnits === undefined || insulinUnits <= 0) {
    return undefined;
  }
  return {
    kind: 'treatment',
    ...source,
    snapshot: {
      kind: 'treatment',
      treatmentTime: timestamp,
      ...entryTime,
      insulinUnits,
      ...metadata,
    },
  };
};

/**
 * Projects source facts only. Equal time/value records remain separate unless
 * they carry the exact same stable Nightscout identity.
 */
export const projectNightscoutMealCandidates = (
  values: readonly unknown[],
  sourceId: NightscoutSourceId,
  window: NightscoutCandidateWindow,
  referenceMs: number,
): readonly MealExternalCandidate[] => {
  const candidates: MealExternalCandidate[] = [];
  values.forEach(raw => {
    const facts = candidateFacts(raw, sourceId, window, referenceMs);
    if (!facts) {
      return;
    }
    const {value, timestamp, source, metadata} = facts;
    const carbohydrates = finiteNumber(value.carbs);
    if (carbohydrates !== undefined && carbohydrates > 0) {
      candidates.push({
        kind: 'carbohydrate',
        ...source,
        snapshot: {
          kind: 'carbohydrate',
          externalCarbTime: timestamp,
          ...facts.entryTime,
          carbohydratesGrams: carbohydrates,
          ...metadata,
        },
      });
      return;
    }
    const treatment = supportingTreatment(facts);
    if (treatment) {
      candidates.push(treatment);
    }
  });
  return sortByReference(
    uniqueByRecordIdentity(candidates),
    referenceMs,
    candidate =>
      candidate.kind === 'carbohydrate'
        ? candidate.snapshot.externalCarbTime
        : candidate.snapshot.treatmentTime,
  );
};

const isActivityEvent = (eventType: string | undefined): boolean =>
  eventType !== undefined &&
  /(exercise|activity|workout|sport)/i.test(eventType);

export const projectNightscoutActivityCandidates = (
  values: readonly unknown[],
  sourceId: NightscoutSourceId,
  window: NightscoutCandidateWindow,
  referenceMs: number,
): readonly ActivityExternalCandidate[] => {
  const candidates: ActivityExternalCandidate[] = [];
  values.forEach(raw => {
    const facts = candidateFacts(raw, sourceId, window, referenceMs);
    if (!facts) {
      return;
    }
    const {value, timestamp, source, metadata} = facts;
    if (isActivityEvent(metadata.eventType)) {
      const durationMinutes = finiteNumber(value.duration);
      const validDuration =
        durationMinutes !== undefined &&
        durationMinutes >= 0 &&
        durationMinutes <= MAX_ACTIVITY_DURATION_MINUTES
          ? durationMinutes
          : undefined;
      candidates.push({
        kind: 'activity',
        ...source,
        snapshot: {
          kind: 'activity',
          startedAt: timestamp,
          ...(validDuration === undefined
            ? {}
            : {endedAt: timestamp + validDuration * 60_000}),
          ...metadata,
        },
      });
      return;
    }
    const treatment = supportingTreatment(facts);
    if (treatment) {
      candidates.push(treatment);
    }
  });
  return sortByReference(
    uniqueByRecordIdentity(candidates),
    referenceMs,
    candidate =>
      candidate.kind === 'activity'
        ? candidate.snapshot.startedAt
        : candidate.snapshot.treatmentTime,
  );
};

const defaultTreatmentLoader: NightscoutTreatmentLoader = async window => {
  return fetchTreatmentsForDateRangeUncached(
    new Date(window.startMs),
    new Date(window.endMs),
  );
};

const assertConfiguredSourceMatchesScope = (
  scope: JournalWorkspaceScope,
): void => {
  const baseUrl = getNightscoutBaseUrl();
  if (!baseUrl) {
    throw new Error('Nightscout is not configured.');
  }
  const identity = deriveWorkspaceIdentity(
    {firebaseUserId: scope.productUserId, nightscoutBaseUrl: baseUrl},
    sha1WorkspaceIdentityDigest,
  );
  if (
    !identity.ok ||
    identity.value.scope.nightscoutSourceId !== scope.nightscoutSourceId
  ) {
    throw new Error('The active Nightscout Source changed during the request.');
  }
};

const loadCandidates = async <TCandidate>(
  loader: NightscoutTreatmentLoader,
  scope: JournalWorkspaceScope,
  assertActiveScope: (scope: JournalWorkspaceScope) => void,
  window: NightscoutCandidateWindow,
  project: (records: readonly unknown[]) => readonly TCandidate[],
): Promise<JournalResult<readonly TCandidate[]>> => {
  try {
    assertActiveScope(scope);
    const value = await loader(window);
    assertActiveScope(scope);
    if (!Array.isArray(value)) {
      return journalError({
        code: JOURNAL_ERROR_CODES.SYNC_FAILED,
        message: 'Nightscout returned an invalid treatment response.',
        retryable: true,
      });
    }
    return journalOk(project(value));
  } catch {
    return journalError({
      code: JOURNAL_ERROR_CODES.OFFLINE,
      message: 'Nightscout treatment records are unavailable.',
      retryable: true,
    });
  }
};

const windowAround = (
  referenceMs: number,
  beforeMs: number | undefined,
  afterMs: number | undefined,
): NightscoutCandidateWindow => ({
  startMs: referenceMs - (beforeMs ?? DEFAULT_WINDOW_MS),
  endMs: referenceMs + (afterMs ?? DEFAULT_WINDOW_MS),
});

/** A strictly read-only Adapter; its dependency graph contains no write API. */
export const createNativeNightscoutExternalRecordReader = (
  dependencies: NativeNightscoutExternalRecordReaderDependencies = {},
): JournalExternalRecordReader => {
  const loader = dependencies.loadTreatments ?? defaultTreatmentLoader;
  const assertActiveScope =
    dependencies.assertActiveScope ?? assertConfiguredSourceMatchesScope;
  return {
    findMealCandidates(
      scope: JournalWorkspaceScope,
      input: FindMealLinkCandidatesInput,
    ) {
      const window = windowAround(
        input.nearMealStart,
        input.beforeMs,
        input.afterMs,
      );
      return loadCandidates(loader, scope, assertActiveScope, window, records =>
        projectNightscoutMealCandidates(
          records,
          scope.nightscoutSourceId,
          window,
          input.nearMealStart,
        ),
      );
    },
    findActivityCandidates(
      scope: JournalWorkspaceScope,
      input: FindActivityLinkCandidatesInput,
    ) {
      const window = windowAround(
        input.nearStartedAt,
        input.beforeMs,
        input.afterMs,
      );
      return loadCandidates(loader, scope, assertActiveScope, window, records =>
        projectNightscoutActivityCandidates(
          records,
          scope.nightscoutSourceId,
          window,
          input.nearStartedAt,
        ),
      );
    },
    async readLinkedRecord(
      scope: JournalWorkspaceScope,
      input: ReadLinkedExternalRecordInput,
    ): Promise<JournalResult<ReadLinkedExternalRecordResult>> {
      const referenceMs =
        input.lastKnown.kind === 'carbohydrate'
          ? input.lastKnown.externalCarbTime
          : input.lastKnown.kind === 'activity'
          ? input.lastKnown.startedAt
          : input.lastKnown.treatmentTime;
      const window = {
        startMs: referenceMs - LINK_REFRESH_WINDOW_MS,
        endMs: referenceMs + LINK_REFRESH_WINDOW_MS,
      };
      try {
        assertActiveScope(scope);
        const value = await loader(window);
        assertActiveScope(scope);
        if (!Array.isArray(value)) {
          return journalOk({kind: 'unavailable', reason: 'unknown'});
        }
        const exact =
          input.lastKnown.kind === 'activity'
            ? projectNightscoutActivityCandidates(
                value,
                scope.nightscoutSourceId,
                window,
                referenceMs,
              ).find(candidate =>
                areExactExternalDuplicates(candidate.record, input.record),
              )
            : projectNightscoutMealCandidates(
                value,
                scope.nightscoutSourceId,
                window,
                referenceMs,
              )
                .filter(candidate => candidate.kind === input.lastKnown.kind)
                .find(candidate =>
                  areExactExternalDuplicates(candidate.record, input.record),
                );
        return exact === undefined
          ? journalOk({kind: 'unavailable', reason: 'not_found'})
          : journalOk({
              kind: 'available',
              record: exact.record,
              snapshot: exact.snapshot,
            });
      } catch {
        return journalOk({
          kind: 'unavailable',
          reason: 'source_unavailable',
        });
      }
    },
  };
};
