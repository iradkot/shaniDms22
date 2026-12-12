import {isRecord} from '../../../modules/shared/values';
import {sha256Hex} from '../../../modules/shared/sha256';
import {
  buildJournalFirestoreCollectionPaths,
  buildJournalFirestorePaths,
  decodeRemoteJournalChange,
  evaluateJournalFirestoreScope,
  journalRemoteError,
  journalRemoteOk,
} from '../../../modules/journal/sync';
import type {
  JournalRemoteAdapter,
  JournalRemoteFailure,
  JournalRemotePullResponse,
  JournalRemotePushResponse,
  RemoteJournalChange,
} from '../../../modules/journal/sync';
import type {JournalWorkspaceScope} from '../../../modules/journal';

export interface JournalFirestoreCommitTime {
  readonly seconds: number;
  readonly nanoseconds: number;
}

export interface JournalFirestoreCursor {
  readonly committedAt: JournalFirestoreCommitTime;
  readonly operationId: string;
}

export type JournalFirestoreDocumentSnapshot =
  | {readonly exists: false}
  | {readonly exists: true; readonly data: unknown};

export interface JournalFirestoreTransaction {
  get(documentPath: string): Promise<JournalFirestoreDocumentSnapshot>;
  set(documentPath: string, value: Readonly<Record<string, unknown>>): void;
  /** Returns the Firestore SDK's server-timestamp sentinel. */
  serverTimestamp(): unknown;
}

export interface JournalFirestoreOperationRecord {
  readonly operationId: string;
  readonly committedAt: JournalFirestoreCommitTime;
  readonly data: unknown;
}

/**
 * Narrow native SDK boundary. Journal sync owns validation, idempotency, paths,
 * and cursors; this gateway owns only atomic Firestore I/O.
 */
export interface JournalFirestoreGateway {
  runTransaction<T>(
    operation: (transaction: JournalFirestoreTransaction) => Promise<T>,
  ): Promise<T>;
  listOperations(input: {
    readonly collectionPath: string;
    readonly after?: JournalFirestoreCursor;
    readonly entryId?: string;
  }): Promise<readonly JournalFirestoreOperationRecord[]>;
}

export interface FirebaseJournalRemoteAdapterDependencies {
  readonly gateway: JournalFirestoreGateway;
  readonly authenticatedUid: () => string | null;
}

type PushTransactionResult =
  | {readonly kind: 'acknowledged'}
  | {readonly kind: 'conflict'; readonly remoteChange: unknown}
  | {readonly kind: 'rejected'; readonly message: string};

interface StoredOperation {
  readonly kind: 'full';
  readonly entryId: string;
  readonly change: RemoteJournalChange;
}

interface StoredCompactedOperation {
  readonly kind: 'compacted';
  readonly entryId: string;
  readonly compactedChange: {
    readonly schemaVersion: 1;
    readonly operationId: string;
    readonly changeKind: 'upsert';
    readonly baseRevision: number | null;
    readonly localRevision: number;
    readonly changedFields: readonly string[];
    readonly contentDigest: string;
  };
}

type DecodedStoredOperation = StoredOperation | StoredCompactedOperation;

interface StoredEntryHead {
  readonly schemaVersion: 1;
  readonly entityId: string;
  readonly operationId: string;
  readonly localRevision: number;
}

const isSafeDocumentId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

const sortedJsonValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortedJsonValue);
  }
  if (!isRecord(value)) {
    return value;
  }
  return Object.keys(value)
    .sort()
    .reduce<Record<string, unknown>>((result, key) => {
      result[key] = sortedJsonValue(value[key]);
      return result;
    }, {});
};

const canonicalJson = (value: unknown): string =>
  JSON.stringify(sortedJsonValue(value));

const changeDigest = (change: RemoteJournalChange): string =>
  sha256Hex(canonicalJson(change));

const changeScope = (change: RemoteJournalChange) =>
  change.changeKind === 'upsert' ? change.document.scope : change.scope;

const changeEntityId = (change: RemoteJournalChange): string =>
  change.changeKind === 'upsert'
    ? change.document.entityId
    : change.tombstone.entityId;

const scopeMatches = (
  remote: ReturnType<typeof changeScope>,
  local: JournalWorkspaceScope,
): boolean =>
  remote.ownerProductUserId === local.productUserId &&
  remote.workspaceId === local.workspaceId &&
  remote.nightscoutSourceId === local.nightscoutSourceId;

const permissionFailure = (): JournalRemoteFailure => ({
  code: 'permission_denied',
  message: 'The signed-in user cannot access this Journal Workspace.',
  retryable: false,
});

const rejectedFailure = (message: string): JournalRemoteFailure => ({
  code: 'remote_rejected',
  message,
  retryable: false,
});

const errorCode = (error: unknown): string | undefined => {
  if (!isRecord(error)) {
    return undefined;
  }
  const code = error.code;
  return typeof code === 'string' ? code.toLocaleLowerCase() : undefined;
};

const mapFirestoreFailure = (error: unknown): JournalRemoteFailure => {
  const code = errorCode(error) ?? '';
  if (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('network-request-failed') ||
    code.includes('cancelled')
  ) {
    return {
      code: 'offline',
      message: 'Journal cloud sync is temporarily unavailable.',
      retryable: true,
    };
  }
  if (code.includes('permission-denied') || code.includes('unauthenticated')) {
    return permissionFailure();
  }
  return {
    code: 'unknown',
    message: 'Journal cloud sync failed unexpectedly.',
    retryable: true,
  };
};

const decodeStoredOperation = (
  value: unknown,
  expectedOperationId: string,
): DecodedStoredOperation | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const keys = Object.keys(value).sort();
  if (typeof value.entryId !== 'string') {
    return undefined;
  }
  if (
    keys.length === 3 &&
    keys[0] === 'change' &&
    keys[1] === 'committedAt' &&
    keys[2] === 'entryId'
  ) {
    const decoded = decodeRemoteJournalChange(value.change);
    if (
      !decoded.ok ||
      decoded.value.operationId !== expectedOperationId ||
      changeEntityId(decoded.value) !== value.entryId
    ) {
      return undefined;
    }
    return {kind: 'full', entryId: value.entryId, change: decoded.value};
  }
  if (
    keys.length !== 3 ||
    keys[0] !== 'committedAt' ||
    keys[1] !== 'compactedChange' ||
    keys[2] !== 'entryId' ||
    !isRecord(value.compactedChange)
  ) {
    return undefined;
  }
  const compacted = value.compactedChange;
  const compactedKeys = Object.keys(compacted).sort();
  if (
    compactedKeys.length !== 7 ||
    compactedKeys[0] !== 'baseRevision' ||
    compactedKeys[1] !== 'changeKind' ||
    compactedKeys[2] !== 'changedFields' ||
    compactedKeys[3] !== 'contentDigest' ||
    compactedKeys[4] !== 'localRevision' ||
    compactedKeys[5] !== 'operationId' ||
    compactedKeys[6] !== 'schemaVersion' ||
    compacted.schemaVersion !== 1 ||
    compacted.operationId !== expectedOperationId ||
    compacted.changeKind !== 'upsert' ||
    (compacted.baseRevision !== null &&
      (!Number.isSafeInteger(compacted.baseRevision) ||
        (compacted.baseRevision as number) <= 0)) ||
    !Number.isSafeInteger(compacted.localRevision) ||
    (compacted.localRevision as number) <= 0 ||
    (compacted.baseRevision !== null &&
      (compacted.baseRevision as number) >=
        (compacted.localRevision as number)) ||
    !Array.isArray(compacted.changedFields) ||
    compacted.changedFields.length === 0 ||
    compacted.changedFields.length > 10 ||
    compacted.changedFields.some(field => typeof field !== 'string') ||
    typeof compacted.contentDigest !== 'string' ||
    !/^[0-9a-f]{64}$/.test(compacted.contentDigest)
  ) {
    return undefined;
  }
  return {
    kind: 'compacted',
    entryId: value.entryId,
    compactedChange: {
      schemaVersion: 1,
      operationId: expectedOperationId,
      changeKind: 'upsert',
      baseRevision: compacted.baseRevision as number | null,
      localRevision: compacted.localRevision as number,
      changedFields: compacted.changedFields as readonly string[],
      contentDigest: compacted.contentDigest,
    },
  };
};

const decodeStoredEntryHead = (
  value: unknown,
  expectedEntityId: string,
): StoredEntryHead | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const keys = Object.keys(value).sort();
  if (
    keys.length !== 4 ||
    keys[0] !== 'entityId' ||
    keys[1] !== 'localRevision' ||
    keys[2] !== 'operationId' ||
    keys[3] !== 'schemaVersion' ||
    value.schemaVersion !== 1 ||
    value.entityId !== expectedEntityId ||
    !isSafeDocumentId(value.operationId) ||
    !Number.isSafeInteger(value.localRevision) ||
    (value.localRevision as number) <= 0
  ) {
    return undefined;
  }
  return {
    schemaVersion: 1,
    entityId: expectedEntityId,
    operationId: value.operationId,
    localRevision: value.localRevision as number,
  };
};

const validCommitTime = (value: unknown): value is JournalFirestoreCommitTime =>
  isRecord(value) &&
  Number.isSafeInteger(value.seconds) &&
  (value.seconds as number) >= 0 &&
  Number.isSafeInteger(value.nanoseconds) &&
  (value.nanoseconds as number) >= 0 &&
  (value.nanoseconds as number) < 1_000_000_000;

const compareCursor = (
  left: JournalFirestoreCursor,
  right: JournalFirestoreCursor,
): number => {
  if (left.committedAt.seconds !== right.committedAt.seconds) {
    return left.committedAt.seconds - right.committedAt.seconds;
  }
  if (left.committedAt.nanoseconds !== right.committedAt.nanoseconds) {
    return left.committedAt.nanoseconds - right.committedAt.nanoseconds;
  }
  return left.operationId.localeCompare(right.operationId);
};

const compareCommitTime = (
  left: JournalFirestoreCommitTime,
  right: JournalFirestoreCommitTime,
): number =>
  left.seconds === right.seconds
    ? left.nanoseconds - right.nanoseconds
    : left.seconds - right.seconds;

const decodeCursor = (value: string): JournalFirestoreCursor | undefined => {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed) || parsed.version !== 1) {
      return undefined;
    }
    const keys = Object.keys(parsed).sort();
    if (
      keys.length !== 4 ||
      keys[0] !== 'nanoseconds' ||
      keys[1] !== 'operationId' ||
      keys[2] !== 'seconds' ||
      keys[3] !== 'version' ||
      !isSafeDocumentId(parsed.operationId) ||
      !validCommitTime({
        seconds: parsed.seconds,
        nanoseconds: parsed.nanoseconds,
      })
    ) {
      return undefined;
    }
    return {
      committedAt: {
        seconds: parsed.seconds as number,
        nanoseconds: parsed.nanoseconds as number,
      },
      operationId: parsed.operationId,
    };
  } catch {
    return undefined;
  }
};

const encodeCursor = (cursor: JournalFirestoreCursor): string =>
  JSON.stringify({
    version: 1,
    seconds: cursor.committedAt.seconds,
    nanoseconds: cursor.committedAt.nanoseconds,
    operationId: cursor.operationId,
  });

const validateChangeForScope = (
  untrusted: unknown,
  scope: JournalWorkspaceScope,
): RemoteJournalChange | undefined => {
  const decoded = decodeRemoteJournalChange(untrusted);
  return decoded.ok && scopeMatches(changeScope(decoded.value), scope)
    ? decoded.value
    : undefined;
};

const aggregateInterveningRemoteChange = async (
  gateway: JournalFirestoreGateway,
  scope: JournalWorkspaceScope,
  local: RemoteJournalChange,
  current: RemoteJournalChange,
): Promise<RemoteJournalChange | undefined> => {
  if (current.changeKind === 'purge') {
    return current;
  }
  if (
    local.baseRevision !== null &&
    local.baseRevision > current.localRevision
  ) {
    return current;
  }
  const collectionPath = buildJournalFirestoreCollectionPaths(scope).operations;
  const entryId = changeEntityId(current);
  const records = await gateway.listOperations({collectionPath, entryId});
  const candidates: RemoteJournalChange[] = [];
  for (const record of records) {
    if (!validCommitTime(record.committedAt)) {
      return undefined;
    }
    const stored = decodeStoredOperation(record.data, record.operationId);
    if (stored === undefined || stored.entryId !== entryId) {
      return undefined;
    }
    if (stored.kind === 'compacted') {
      continue;
    }
    if (
      !scopeMatches(changeScope(stored.change), scope) ||
      changeEntityId(stored.change) !== entryId
    ) {
      return undefined;
    }
    candidates.push(stored.change);
  }
  const chain: RemoteJournalChange[] = [];
  let revision = local.baseRevision;
  while (revision !== current.localRevision) {
    const matches = candidates.filter(
      change =>
        change.baseRevision === revision &&
        change.localRevision <= current.localRevision,
    );
    if (matches.length !== 1 || chain.includes(matches[0]!)) {
      return undefined;
    }
    const next = matches[0]!;
    chain.push(next);
    revision = next.localRevision;
  }
  const head = chain[chain.length - 1];
  if (
    head === undefined ||
    head.operationId !== current.operationId ||
    canonicalJson(head) !== canonicalJson(current)
  ) {
    return undefined;
  }
  return {
    ...current,
    baseRevision: local.baseRevision,
    changedFields: [
      ...new Set(
        chain.reduce<string[]>((fields, change) => {
          fields.push(...change.changedFields);
          return fields;
        }, []),
      ),
    ],
  };
};

const compactPurgedOperations = async (
  gateway: JournalFirestoreGateway,
  scope: JournalWorkspaceScope,
  purge: Extract<RemoteJournalChange, {changeKind: 'purge'}>,
): Promise<boolean> => {
  const collectionPath = buildJournalFirestoreCollectionPaths(scope).operations;
  const entryId = purge.tombstone.entityId;
  const records = await gateway.listOperations({collectionPath, entryId});
  // Firestore rules have a 1,000-expression budget per multi-document request.
  // Compact one immutable health snapshot per transaction so a long history
  // cannot make a valid purge fail at the rules boundary.
  const chunkSize = 1;
  for (let offset = 0; offset < records.length; offset += chunkSize) {
    const chunk = records.slice(offset, offset + chunkSize);
    const compacted = await gateway.runTransaction(async transaction => {
      const writes: Array<{
        readonly path: string;
        readonly value: Readonly<Record<string, unknown>>;
      }> = [];
      for (const record of chunk) {
        const paths = buildJournalFirestorePaths(
          scope,
          entryId,
          record.operationId,
        );
        const snapshot = await transaction.get(paths.operation);
        if (!snapshot.exists || !isRecord(snapshot.data)) {
          return false;
        }
        const stored = decodeStoredOperation(snapshot.data, record.operationId);
        if (stored === undefined || stored.entryId !== entryId) {
          return false;
        }
        if (stored.kind === 'compacted') {
          continue;
        }
        if (
          !scopeMatches(changeScope(stored.change), scope) ||
          changeEntityId(stored.change) !== entryId
        ) {
          return false;
        }
        if (stored.change.changeKind === 'purge') {
          continue;
        }
        writes.push({
          path: paths.operation,
          value: {
            entryId,
            compactedChange: {
              schemaVersion: 1,
              operationId: stored.change.operationId,
              changeKind: 'upsert',
              baseRevision: stored.change.baseRevision,
              localRevision: stored.change.localRevision,
              changedFields: stored.change.changedFields,
              contentDigest: changeDigest(stored.change),
            },
            committedAt: snapshot.data.committedAt,
          },
        });
      }
      writes.forEach(write => transaction.set(write.path, write.value));
      return true;
    });
    if (!compacted) {
      return false;
    }
  }
  return true;
};

export const createFirebaseJournalRemoteAdapter = (
  dependencies: FirebaseJournalRemoteAdapterDependencies,
): JournalRemoteAdapter => ({
  async push(input) {
    let authenticatedUid: string | null;
    try {
      authenticatedUid = dependencies.authenticatedUid();
    } catch (error) {
      return journalRemoteError(mapFirestoreFailure(error));
    }
    const scopeDecision = evaluateJournalFirestoreScope(
      authenticatedUid,
      input.scope,
    );
    if (!scopeDecision.allowed) {
      return journalRemoteError(permissionFailure());
    }
    const change = validateChangeForScope(input.change, input.scope);
    if (change === undefined) {
      return journalRemoteError(
        rejectedFailure('The local Journal change is not safe to upload.'),
      );
    }
    let paths: ReturnType<typeof buildJournalFirestorePaths>;
    try {
      paths = buildJournalFirestorePaths(
        input.scope,
        changeEntityId(change),
        change.operationId,
      );
    } catch {
      return journalRemoteError(
        rejectedFailure('The Journal change contains an unsafe document ID.'),
      );
    }

    try {
      const transactionResult =
        await dependencies.gateway.runTransaction<PushTransactionResult>(
          async transaction => {
            const existingOperation = await transaction.get(paths.operation);
            if (existingOperation.exists) {
              const stored = decodeStoredOperation(
                existingOperation.data,
                change.operationId,
              );
              if (
                stored === undefined ||
                (stored.kind === 'full'
                  ? canonicalJson(stored.change) !== canonicalJson(change)
                  : stored.compactedChange.contentDigest !==
                    changeDigest(change))
              ) {
                return {
                  kind: 'rejected',
                  message:
                    'The Journal operation ID is already bound to different content.',
                };
              }
              return {kind: 'acknowledged'};
            }

            const currentEntry = await transaction.get(paths.entry);
            if (currentEntry.exists) {
              const current = decodeStoredEntryHead(
                currentEntry.data,
                changeEntityId(change),
              );
              if (current === undefined) {
                return {
                  kind: 'rejected',
                  message: 'The current remote Journal entry is invalid.',
                };
              }
              if (current.localRevision !== change.baseRevision) {
                const currentPaths = buildJournalFirestorePaths(
                  input.scope,
                  current.entityId,
                  current.operationId,
                );
                const currentOperation = await transaction.get(
                  currentPaths.operation,
                );
                if (!currentOperation.exists) {
                  return {
                    kind: 'rejected',
                    message: 'The current remote Journal operation is missing.',
                  };
                }
                const stored = decodeStoredOperation(
                  currentOperation.data,
                  current.operationId,
                );
                if (
                  stored === undefined ||
                  stored.kind !== 'full' ||
                  stored.entryId !== current.entityId ||
                  stored.change.localRevision !== current.localRevision ||
                  !scopeMatches(changeScope(stored.change), input.scope)
                ) {
                  return {
                    kind: 'rejected',
                    message: 'The current remote Journal operation is invalid.',
                  };
                }
                return {kind: 'conflict', remoteChange: stored.change};
              }
            } else if (change.baseRevision !== null) {
              return {
                kind: 'rejected',
                message:
                  'The remote Journal entry for this base revision is missing.',
              };
            }

            transaction.set(paths.entry, {
              schemaVersion: 1,
              entityId: changeEntityId(change),
              operationId: change.operationId,
              localRevision: change.localRevision,
            });
            transaction.set(paths.operation, {
              entryId: changeEntityId(change),
              change,
              committedAt: transaction.serverTimestamp(),
            });
            return {kind: 'acknowledged'};
          },
        );
      if (transactionResult.kind === 'rejected') {
        return journalRemoteError(rejectedFailure(transactionResult.message));
      }
      if (transactionResult.kind === 'conflict') {
        const current = validateChangeForScope(
          transactionResult.remoteChange,
          input.scope,
        );
        if (current === undefined) {
          return journalRemoteError(
            rejectedFailure('The current remote Journal operation is invalid.'),
          );
        }
        const remoteChange = await aggregateInterveningRemoteChange(
          dependencies.gateway,
          input.scope,
          change,
          current,
        );
        if (remoteChange === undefined) {
          return journalRemoteError(
            rejectedFailure(
              'The remote Journal revision history is incomplete or invalid.',
            ),
          );
        }
        return journalRemoteOk<JournalRemotePushResponse>({
          kind: 'conflict',
          remoteChange,
        });
      }
      if (
        change.changeKind === 'purge' &&
        !(await compactPurgedOperations(
          dependencies.gateway,
          input.scope,
          change,
        ))
      ) {
        return journalRemoteError(
          rejectedFailure(
            'The purged Journal history could not be compacted safely.',
          ),
        );
      }
      return journalRemoteOk<JournalRemotePushResponse>({
        kind: 'acknowledged',
        operationId: change.operationId,
        acceptedRevision: change.localRevision,
      });
    } catch (error) {
      return journalRemoteError(mapFirestoreFailure(error));
    }
  },

  async pull(input) {
    let authenticatedUid: string | null;
    try {
      authenticatedUid = dependencies.authenticatedUid();
    } catch (error) {
      return journalRemoteError(mapFirestoreFailure(error));
    }
    const scopeDecision = evaluateJournalFirestoreScope(
      authenticatedUid,
      input.scope,
    );
    if (!scopeDecision.allowed) {
      return journalRemoteError(permissionFailure());
    }
    const after =
      input.cursor === undefined ? undefined : decodeCursor(input.cursor);
    if (input.cursor !== undefined && after === undefined) {
      return journalRemoteError(
        rejectedFailure('The local Journal sync cursor is invalid.'),
      );
    }
    let collectionPath: string;
    try {
      collectionPath = buildJournalFirestoreCollectionPaths(
        input.scope,
      ).operations;
    } catch {
      return journalRemoteError(
        rejectedFailure(
          'The Journal Workspace contains an unsafe document ID.',
        ),
      );
    }

    try {
      const records = await dependencies.gateway.listOperations(
        after === undefined ? {collectionPath} : {collectionPath, after},
      );
      let latestCursor = after;
      let previousRecord: JournalFirestoreCursor | undefined;
      const changes: RemoteJournalChange[] = [];
      for (const record of records) {
        const cursor: JournalFirestoreCursor = {
          committedAt: record.committedAt,
          operationId: record.operationId,
        };
        const stored = decodeStoredOperation(record.data, record.operationId);
        if (
          !validCommitTime(record.committedAt) ||
          !isSafeDocumentId(record.operationId) ||
          stored === undefined ||
          !isSafeDocumentId(stored.entryId) ||
          (previousRecord !== undefined &&
            compareCursor(cursor, previousRecord) <= 0) ||
          (after !== undefined &&
            compareCommitTime(cursor.committedAt, after.committedAt) < 0)
        ) {
          return journalRemoteError(
            rejectedFailure('Firestore returned an invalid Journal operation.'),
          );
        }
        previousRecord = cursor;
        if (
          after !== undefined &&
          compareCommitTime(cursor.committedAt, after.committedAt) === 0 &&
          cursor.operationId === after.operationId
        ) {
          continue;
        }
        if (
          stored.kind === 'full' &&
          !scopeMatches(changeScope(stored.change), input.scope)
        ) {
          return journalRemoteError(
            rejectedFailure('Firestore returned an invalid Journal operation.'),
          );
        }
        if (stored.kind === 'full') {
          changes.push(stored.change);
        }
        if (
          latestCursor === undefined ||
          compareCursor(cursor, latestCursor) > 0
        ) {
          latestCursor = cursor;
        }
      }
      const response: JournalRemotePullResponse = {
        changes,
        ...(latestCursor === undefined
          ? {}
          : {cursor: encodeCursor(latestCursor)}),
      };
      return journalRemoteOk(response);
    } catch (error) {
      return journalRemoteError(mapFirestoreFailure(error));
    }
  },
});
