import {
  parsePersonalPattern,
  samePatternFingerprint,
  type PersonalPattern,
  type PersonalPatternSet,
} from '../../modules/personalPatterns';
import {
  assertLocalAccountActive,
  withLocalAccountWrite,
  type LocalAccountWorkspaceScope,
} from '../../modules/privacy/localAccountCleanup';
import {isRecord} from '../../modules/shared/values';
import type {RecommendationMemoryStorage} from '../aiRecommendations/recommendationMemory';
import {validNoteText} from './memoryNotes';

export const MAX_PATTERN_RECORDS = 40;
export const MAX_PATTERN_CORRECTION_LENGTH = 200;

/** `suggested` is the absence of a decision, so it is never written. */
export type PatternState = 'suggested' | 'approved' | 'notAccurate' | 'hidden';
export interface PatternRecord {
  readonly state: Exclude<PatternState, 'suggested'>;
  /** The latest calculation of the pattern the person decided on. */
  readonly pattern: PersonalPattern;
  /** The numbers they saw. Later small shifts are measured from here. */
  readonly decidedFingerprint: string;
  readonly decidedAt: number;
  /** The person's words. Kept on the device, never sent to the AI service. */
  readonly correction?: string;
}
type Records = readonly PatternRecord[];

export const validPatternCorrection = (value: unknown): value is string =>
  validNoteText(value) && value.length <= MAX_PATTERN_CORRECTION_LENGTH;

export function validatePatternRecords(value: unknown): Records {
  if (!Array.isArray(value) || value.length > MAX_PATTERN_RECORDS) {
    throw new Error('Invalid patterns');
  }
  const ids = new Set<string>();
  return value.map((item): PatternRecord => {
    if (
      !isRecord(item) ||
      (item.state !== 'approved' &&
        item.state !== 'notAccurate' &&
        item.state !== 'hidden') ||
      typeof item.decidedAt !== 'number' ||
      !Number.isSafeInteger(item.decidedAt) ||
      item.decidedAt <= 0 ||
      typeof item.decidedFingerprint !== 'string' ||
      (item.correction !== undefined &&
        (item.state !== 'notAccurate' ||
          !validPatternCorrection(item.correction)))
    ) {
      throw new Error('Invalid pattern record');
    }
    const pattern = parsePersonalPattern(item.pattern);
    if (
      ids.has(pattern.id) ||
      !samePatternFingerprint(item.decidedFingerprint, pattern.fingerprint)
    ) {
      throw new Error('Invalid pattern record');
    }
    ids.add(pattern.id);
    return {
      state: item.state,
      pattern,
      decidedFingerprint: item.decidedFingerprint,
      decidedAt: item.decidedAt,
      ...(item.correction === undefined
        ? {}
        : {correction: item.correction.trim()}),
    };
  });
}

/** The decision that still applies to a freshly calculated pattern. */
export const patternRecordFor = (
  records: Records,
  pattern: PersonalPattern,
): PatternRecord | undefined =>
  records.find(record =>
    samePatternFingerprint(record.decidedFingerprint, pattern.fingerprint),
  );

export function decidePattern(
  records: Records,
  input: {
    readonly pattern: PersonalPattern;
    readonly state: PatternState;
    readonly correction?: string | undefined;
    readonly now: number;
  },
): Records {
  const {pattern, state, now} = input;
  const others = records.filter(
    record =>
      record.pattern.id !== pattern.id &&
      record !== patternRecordFor(records, pattern),
  );
  if (state === 'suggested') {
    return others;
  }
  const correction = input.correction?.trim();
  return validatePatternRecords([
    {
      state,
      pattern,
      decidedFingerprint: pattern.fingerprint,
      decidedAt: now,
      ...(state === 'notAccurate' && correction ? {correction} : {}),
    },
    ...others,
  ]);
}

/**
 * After a new calculation, an approval follows its pattern while the numbers
 * are materially the same. If they moved or the pattern is gone, the approval
 * ends: the person agreed to share those numbers, not any later ones.
 * With too little data nothing can be concluded, so records are left to age.
 */
export function reconcilePatterns(
  records: Records,
  set: PersonalPatternSet,
): Records {
  if (set.status !== 'ready') {
    return records;
  }
  const used = new Set<string>();
  return records.flatMap(record => {
    if (record.state !== 'approved') {
      return [record];
    }
    const pattern = set.patterns.find(
      item =>
        !used.has(item.id) &&
        samePatternFingerprint(record.decidedFingerprint, item.fingerprint) &&
        !records.some(
          other => other !== record && other.pattern.id === item.id,
        ),
    );
    if (!pattern) {
      return [];
    }
    used.add(pattern.id);
    return [{...record, pattern}];
  });
}

const queues = new WeakMap<object, Map<string, Promise<void>>>();

/** Local to one account and workspace, like approved notes, and never synced.
 * An unreadable or foreign record throws, so nothing from it can be shared. */
export function createPatternStore({
  storage,
  scopeId,
  accountScope,
}: {
  storage: RecommendationMemoryStorage;
  scopeId: string;
  accountScope?: LocalAccountWorkspaceScope | undefined;
}) {
  const uid = accountScope?.productUserId;
  // Account deletion recognises the owner in the fourth part of this key.
  const key = accountScope
    ? 'shani.ai:v2:chat-patterns:' +
      encodeURIComponent(accountScope.productUserId) +
      ':' +
      encodeURIComponent(accountScope.workspaceId)
    : 'shani.ai.patterns.v1:' + encodeURIComponent(scopeId);
  const queue = queues.get(storage) ?? new Map<string, Promise<void>>();
  queues.set(storage, queue);
  const check = async () => {
    if (!scopeId.trim()) {
      throw new Error('No pattern scope');
    }
    if (uid) {
      await assertLocalAccountActive(storage, uid);
    }
  };
  const load = async (): Promise<Records> => {
    await check();
    const raw = await storage.getItem(key);
    if (raw === null) {
      return [];
    }
    const record: unknown = JSON.parse(raw);
    if (
      !isRecord(record) ||
      record.schemaVersion !== 1 ||
      record.ownerScope !== scopeId ||
      record.ownerProductUserId !== uid
    ) {
      throw new Error('Invalid pattern owner');
    }
    const records = validatePatternRecords(record.records);
    await check();
    return records;
  };
  const write = (change: ((current: Records) => Records) | 'clear') => {
    const task = (queue.get(key) ?? Promise.resolve()).then(() =>
      withLocalAccountWrite(storage, uid, async () => {
        await check();
        const current = change === 'clear' ? undefined : await load();
        const records =
          change === 'clear' || !current
            ? []
            : validatePatternRecords(change(current));
        if (!current || JSON.stringify(current) !== JSON.stringify(records)) {
          await storage.setItem(
            key,
            JSON.stringify({
              schemaVersion: 1,
              ownerScope: scopeId,
              ownerProductUserId: uid,
              records,
            }),
          );
        }
        return records;
      }),
    );
    const settled = task.then(
      () => undefined,
      () => undefined,
    );
    queue.set(key, settled);
    settled.then(() => {
      if (queue.get(key) === settled) {
        queue.delete(key);
      }
    });
    return task;
  };
  return {
    read: async () => {
      await queue.get(key);
      return load();
    },
    write,
  };
}
