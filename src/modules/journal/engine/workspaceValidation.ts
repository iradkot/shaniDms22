import type {
  ActivityExternalTransferUndoReceipt,
  ResolveActivityConflictInput,
} from '../contracts/activitiesWorkspace';
import type {
  MealExternalTransferUndoReceipt,
  ResolveMealConflictInput,
} from '../contracts/mealsWorkspace';
import type {ActivitySnapshot} from '../domain/activities';
import type {MealSnapshot} from '../domain/meals';
import {
  JOURNAL_ERROR_CODES,
  journalError,
  journalOk,
  type JournalResult,
} from '../contracts/result';
import type {ExternalRecordReference} from '../domain/externalRecords';
import {
  parseJournalConflictId,
  parseRevision,
  type JournalConflictId,
  type Revision,
  type NightscoutSourceId,
} from '../domain/identifiers';
import type {ParseResult} from '../domain/validation';
import {parseExternalReference} from './externalValidation';
import {
  invalidInput,
  storageFailure,
  validationIssue,
} from './operationHelpers';
import type {JournalWorkspaceRuntime} from './workspaceRuntime';

export const revisionConflict = (
  runtime: JournalWorkspaceRuntime,
  entry: MealSnapshot | ActivitySnapshot,
  expectedRevision: Revision,
) =>
  journalError({
    code: JOURNAL_ERROR_CODES.REVISION_CONFLICT,
    message: `This ${entry.kind} changed after it was opened.`,
    retryable: false,
    expected: expectedRevision,
    actual: entry.revision,
    conflictingFields: runtime.conflictingFields(entry.id, expectedRevision),
  });

export const validNow = (runtime: JournalWorkspaceRuntime): number => {
  const now = runtime.dependencies.clock.now();
  if (!Number.isSafeInteger(now) || now <= 0) {
    throw new Error('Journal clock returned an invalid timestamp.');
  }
  return now;
};

export const nextConflictId = (
  runtime: JournalWorkspaceRuntime,
): JournalResult<JournalConflictId> => {
  const rawConflictId = runtime.dependencies.ids.nextOperationId().trim();
  if (rawConflictId.length === 0) {
    return storageFailure(new Error('Journal conflict IDs cannot be empty.'));
  }
  const conflictId = parseJournalConflictId(`conflict_${rawConflictId}`, [
    'conflictId',
  ]);
  if (!conflictId.ok) {
    return storageFailure(new Error('Journal conflict IDs cannot be empty.'));
  }
  return journalOk(conflictId.value);
};

export const parseConflictTarget = <Id extends string>(
  parsedId: ParseResult<Id>,
  input: ResolveMealConflictInput | ResolveActivityConflictInput,
): JournalResult<{
  id: Id;
  conflictId: JournalConflictId;
  revision: Revision;
}> => {
  const parsedConflictId = parseJournalConflictId(input.conflictId, [
    'conflictId',
  ]);
  const parsedRevision = parseRevision(input.expectedRevision, [
    'expectedRevision',
  ]);
  if (
    !parsedId.ok ||
    !parsedConflictId.ok ||
    !parsedRevision.ok ||
    (input.decision !== 'keep_current' && input.decision !== 'apply_proposed')
  ) {
    return invalidInput([
      ...(!parsedId.ok ? parsedId.issues : []),
      ...(!parsedConflictId.ok ? parsedConflictId.issues : []),
      ...(!parsedRevision.ok ? parsedRevision.issues : []),
      ...(input.decision !== 'keep_current' &&
      input.decision !== 'apply_proposed'
        ? [
            validationIssue(
              ['decision'],
              'Expected keep_current or apply_proposed.',
            ),
          ]
        : []),
    ]);
  }
  return journalOk({
    id: parsedId.value,
    conflictId: parsedConflictId.value,
    revision: parsedRevision.value,
  });
};

export const parseTransferUndo = <Id extends string>(
  receipt:
    | MealExternalTransferUndoReceipt
    | ActivityExternalTransferUndoReceipt,
  sourceId: ParseResult<Id>,
  destinationId: ParseResult<Id>,
  nightscoutSourceId: NightscoutSourceId,
): JournalResult<{
  source: Id;
  destination: Id;
  sourceRevision: Revision;
  destinationRevision: Revision;
  record: ExternalRecordReference;
}> => {
  const sourceRevision = parseRevision(receipt.sourceRevisionAfterTransfer, [
    'sourceRevisionAfterTransfer',
  ]);
  const destinationRevision = parseRevision(
    receipt.destinationRevisionAfterTransfer,
    ['destinationRevisionAfterTransfer'],
  );
  const parsedRecord = parseExternalReference(
    receipt.previousSourceLink.record,
    nightscoutSourceId,
    ['previousSourceLink', 'record'],
  );
  if (
    !sourceId.ok ||
    !destinationId.ok ||
    !sourceRevision.ok ||
    !destinationRevision.ok ||
    !parsedRecord.ok ||
    (sourceId.ok && destinationId.ok && sourceId.value === destinationId.value)
  ) {
    return invalidInput([
      ...(!sourceId.ok ? sourceId.issues : []),
      ...(!destinationId.ok ? destinationId.issues : []),
      ...(!sourceRevision.ok ? sourceRevision.issues : []),
      ...(!destinationRevision.ok ? destinationRevision.issues : []),
      ...(!parsedRecord.ok ? parsedRecord.issues : []),
      ...(sourceId.ok &&
      destinationId.ok &&
      sourceId.value === destinationId.value
        ? [
            validationIssue(
              [
                receipt.kind === 'meal_external_transfer'
                  ? 'destinationMealId'
                  : 'destinationActivityId',
              ],
              'The receipt is invalid.',
            ),
          ]
        : []),
    ]);
  }
  return journalOk({
    source: sourceId.value,
    destination: destinationId.value,
    sourceRevision: sourceRevision.value,
    destinationRevision: destinationRevision.value,
    record: parsedRecord.value,
  });
};
