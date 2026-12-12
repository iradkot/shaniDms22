import {
  JOURNAL_ERROR_CODES,
  journalError,
  journalOk,
  type JournalResult,
} from '../contracts/result';
import type {
  ActivityExternalEventLink,
  ActivitySnapshot,
} from '../domain/activities';
import type {MealExternalEventLink, MealSnapshot} from '../domain/meals';
import {
  areExactExternalDuplicates,
  parseExternalActivityRecordSnapshot,
  parseExternalCarbRecordSnapshot,
  parseExternalTreatmentRecordSnapshot,
  type ExternalRecordAvailability,
  type ExternalRecordReference,
  type ExternalRecordSnapshot,
  type ReadLinkedExternalRecordResult,
} from '../domain/externalRecords';
import type {Revision} from '../domain/identifiers';
import type {JournalExternalRecordReader} from './types';
import type {JournalWorkspaceRuntime} from './workspaceRuntime';
import {revisionConflict} from './workspaceValidation';
import {invalidInput, validationIssue} from './operationHelpers';

type ExternalLink = ActivityExternalEventLink | MealExternalEventLink;
type Availability = ExternalRecordAvailability<ExternalRecordSnapshot>;

export const readCandidates = async <T>(
  reader: JournalExternalRecordReader | undefined,
  near: number,
  input: {beforeMs?: number; afterMs?: number},
  load: (
    source: JournalExternalRecordReader,
  ) => Promise<JournalResult<readonly T[]>>,
  sanitize: (items: readonly T[]) => readonly T[] | undefined,
): Promise<JournalResult<readonly T[]>> => {
  if (
    !Number.isSafeInteger(near) ||
    near <= 0 ||
    (input.beforeMs !== undefined && input.beforeMs < 0) ||
    (input.afterMs !== undefined && input.afterMs < 0)
  ) {
    return invalidInput([
      validationIssue([], 'The candidate search window is invalid.'),
    ]);
  }
  if (reader === undefined) {
    return journalOk<readonly T[]>([]);
  }
  try {
    const result = await load(reader);
    if (!result.ok) {
      return result;
    }
    const sanitized = sanitize(result.value);
    return sanitized !== undefined
      ? journalOk(sanitized)
      : journalError({
          code: JOURNAL_ERROR_CODES.SYNC_FAILED,
          message: 'Nightscout returned invalid link candidates.',
          retryable: true,
        });
  } catch {
    return journalError({
      code: JOURNAL_ERROR_CODES.OFFLINE,
      message: 'Nightscout link candidates are unavailable.',
      retryable: true,
    });
  }
};

const lastKnownSnapshot = (
  link: ExternalLink,
): ExternalRecordSnapshot | undefined =>
  link.external.kind === 'available'
    ? link.external.snapshot
    : link.external.lastKnown;

// Refresh outside the mutation queue. A stale or missing source keeps the last known fact.
export const readExternalLink = async (
  runtime: JournalWorkspaceRuntime,
  link: ExternalLink,
  record: ExternalRecordReference,
): Promise<JournalResult<Availability>> => {
  const lastKnown = lastKnownSnapshot(link);
  if (lastKnown === undefined) {
    return journalError({
      code: JOURNAL_ERROR_CODES.EXTERNAL_RECORD_UNAVAILABLE,
      message: 'The linked record has no last-known snapshot to refresh.',
      retryable: true,
    });
  }
  let read: ReadLinkedExternalRecordResult;
  const reader = runtime.dependencies.externalRecords;
  if (reader === undefined) {
    read = {kind: 'unavailable', reason: 'source_unavailable'};
  } else {
    try {
      const result = await reader.readLinkedRecord(runtime.scope, {
        record,
        lastKnown,
      });
      read = result.ok
        ? result.value
        : {kind: 'unavailable', reason: 'source_unavailable'};
    } catch {
      read = {kind: 'unavailable', reason: 'source_unavailable'};
    }
  }
  if (read.kind === 'unavailable') {
    return journalOk({
      kind: 'unavailable',
      checkedAt: 0,
      reason: read.reason,
      lastKnown,
    });
  }
  if (!areExactExternalDuplicates(read.record, link.record)) {
    return journalError({
      code: JOURNAL_ERROR_CODES.SYNC_FAILED,
      message: 'Nightscout returned a different external record identity.',
      retryable: true,
    });
  }
  const parsed =
    link.role.kind === 'activity'
      ? parseExternalActivityRecordSnapshot(read.snapshot)
      : link.role.kind === 'reported_carbohydrate'
      ? parseExternalCarbRecordSnapshot(read.snapshot)
      : parseExternalTreatmentRecordSnapshot(read.snapshot);
  if (!parsed.ok) {
    return journalError({
      code: JOURNAL_ERROR_CODES.SYNC_FAILED,
      message: 'Nightscout returned an invalid linked record.',
      retryable: true,
    });
  }
  return journalOk({kind: 'available', checkedAt: 0, snapshot: parsed.value});
};

// Re-check the latest local snapshot inside the queue, after the network read.
export const refreshedAvailability = (
  currentLink: ExternalLink,
  read: Availability,
  checkedAt: number,
): Availability => {
  if (read.kind === 'available') return {...read, checkedAt};
  const lastKnown = lastKnownSnapshot(currentLink);
  return {
    kind: 'unavailable',
    checkedAt,
    reason: read.reason,
    ...(lastKnown === undefined ? {} : {lastKnown}),
  };
};

export const conflictingLinkFields = (
  runtime: JournalWorkspaceRuntime,
  entry: MealSnapshot | ActivitySnapshot,
  expected: Revision,
): readonly string[] =>
  expected < entry.revision
    ? runtime.conflictingFieldsFor(entry.id, expected, ['externalLinks'])
    : [];

export const linkRevisionConflict = (
  runtime: JournalWorkspaceRuntime,
  entry: MealSnapshot | ActivitySnapshot,
  expected: Revision,
): boolean =>
  expected > entry.revision ||
  conflictingLinkFields(runtime, entry, expected).length > 0;

export const transferRevisionError = (
  runtime: JournalWorkspaceRuntime,
  source: MealSnapshot | ActivitySnapshot,
  sourceRevision: Revision,
  destination: MealSnapshot | ActivitySnapshot,
  destinationRevision: Revision,
) => {
  if (linkRevisionConflict(runtime, source, sourceRevision)) {
    return revisionConflict(runtime, source, sourceRevision);
  }
  if (linkRevisionConflict(runtime, destination, destinationRevision)) {
    // Preserve source-first reporting when both revisions are stale.
    return sourceRevision < source.revision
      ? revisionConflict(runtime, source, sourceRevision)
      : revisionConflict(runtime, destination, destinationRevision);
  }
  return undefined;
};

export const validateTransferOwnership = (
  originalSource: MealSnapshot | ActivitySnapshot,
  previousDestination: MealSnapshot | ActivitySnapshot,
  record: ExternalRecordReference,
): JournalResult<never> | undefined => {
  if (
    originalSource.externalLinks.some(link =>
      areExactExternalDuplicates(link.record, record),
    ) ||
    !previousDestination.externalLinks.some(link =>
      areExactExternalDuplicates(link.record, record),
    )
  ) {
    return journalError({
      code: JOURNAL_ERROR_CODES.EXTERNAL_RECORD_UNAVAILABLE,
      message: 'The transferred link changed and cannot be undone safely.',
      retryable: false,
    });
  }
  return undefined;
};
