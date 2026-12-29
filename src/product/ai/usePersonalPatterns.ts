import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  buildPersonalPatterns,
  type PersonalPattern,
  type PersonalPatternSet,
} from '../../modules/personalPatterns';
import type {
  TrendsGlucoseSample,
  TrendsRangeThresholds,
} from '../../modules/trends';
import {
  createPatternStore,
  decidePattern,
  patternRecordFor,
  reconcilePatterns,
  type PatternRecord,
  type PatternState,
} from '../../services/personalChat/patternStore';
import type {RecommendationRuntimePorts} from './useRecommendationRuntime';

export type LoadPatternGlucose = (signal: AbortSignal) => Promise<{
  readonly samples: readonly TrendsGlucoseSample[];
  readonly thresholds: TrendsRangeThresholds;
}>;

export interface PersonalPatternItem {
  readonly pattern: PersonalPattern;
  readonly state: PatternState;
  readonly correction?: string;
}

export interface PersonalPatternsView {
  readonly status: 'idle' | 'loading' | 'error' | 'insufficient' | 'ready';
  readonly items: readonly PersonalPatternItem[];
  /** What was examined, also when there was too little of it. */
  readonly examined?: Pick<
    PersonalPatternSet,
    'windowDays' | 'daysCovered' | 'coveragePercent' | 'computedAt'
  >;
  /** Patterns can only be shared with chat while personal memory is on. */
  readonly canShare: boolean;
  refresh(): Promise<void>;
  decide(
    pattern: PersonalPattern,
    state: PatternState,
    correction?: string,
  ): Promise<void>;
}

declare module './runtime' {
  interface AiAnalystModuleRuntime {
    /** Present when the host can read glucose history for this workspace. */
    readonly personalPatterns?: PersonalPatternsView;
  }
}

interface Loaded {
  readonly set: PersonalPatternSet;
  readonly records: readonly PatternRecord[];
}

/** Calculates on request, on the device. A result that arrives after a
 * workspace or account switch is dropped, and cannot save a decision. */
export function usePersonalPatterns(
  ports: RecommendationRuntimePorts,
  memoryEnabled: boolean,
) {
  const {scopeId, storage, accountScope, loadPatternGlucose, locale} = ports;
  const uid = accountScope?.productUserId;
  const workspaceId = accountScope?.workspaceId;
  const store = useMemo(
    () =>
      scopeId
        ? createPatternStore({
            storage,
            scopeId,
            accountScope:
              uid && workspaceId
                ? {productUserId: uid, workspaceId}
                : undefined,
          })
        : undefined,
    [scopeId, storage, uid, workspaceId],
  );
  const [status, setStatus] = useState<PersonalPatternsView['status']>('idle');
  const [loaded, setLoaded] = useState<Loaded>();
  const active = useRef(store);
  const request = useRef<AbortController | undefined>(undefined);
  // Hosts recreate this callback on every render.
  const loader = useRef(loadPatternGlucose);
  loader.current = loadPatternGlucose;

  useLayoutEffect(() => {
    active.current = store;
    return () => {
      active.current = undefined;
      request.current?.abort();
      request.current = undefined;
      setStatus('idle');
      setLoaded(undefined);
    };
  }, [store]);
  useEffect(() => () => request.current?.abort(), []);

  const refresh = useCallback(async () => {
    const load = loader.current;
    if (!store || !load || active.current !== store) {
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const current = () =>
      active.current === store && request.current === controller;
    setStatus('loading');
    try {
      const {samples, thresholds} = await load(controller.signal);
      if (!current()) {
        return;
      }
      const set = buildPersonalPatterns(samples, {
        nowMs: Date.now(),
        thresholds,
        // The Hebrew interface follows the Israeli weekend.
        weekendStartDay: locale === 'he' ? 5 : 6,
      });
      const records = await store.write(saved => reconcilePatterns(saved, set));
      if (current()) {
        setLoaded({set, records});
        setStatus(set.status);
      }
    } catch {
      if (current()) {
        setLoaded(undefined);
        setStatus('error');
      }
    }
  }, [store, locale]);

  const decide: PersonalPatternsView['decide'] = async (
    pattern,
    state,
    correction,
  ) => {
    if (
      !store ||
      active.current !== store ||
      !loaded?.set.patterns.includes(pattern) ||
      (state === 'approved' && !memoryEnabled)
    ) {
      throw new Error('Pattern unavailable');
    }
    const records = await store.write(saved =>
      decidePattern(saved, {pattern, state, correction, now: Date.now()}),
    );
    if (active.current === store) {
      setLoaded(value => value && {...value, records});
    }
  };

  const view: PersonalPatternsView = {
    status,
    canShare: memoryEnabled,
    items: (loaded?.set.patterns ?? []).map(pattern => {
      const record = patternRecordFor(loaded?.records ?? [], pattern);
      return {
        pattern,
        state: record?.state ?? 'suggested',
        ...(record?.correction ? {correction: record.correction} : {}),
      };
    }),
    ...(loaded ? {examined: loaded.set} : {}),
    refresh,
    decide,
  };
  return {
    available: !!store && !!loadPatternGlucose,
    view,
    /** An unreadable store must not block chat. It only shares nothing. */
    readRecords: async (): Promise<readonly PatternRecord[]> => {
      try {
        return store ? await store.read() : [];
      } catch {
        return [];
      }
    },
    clear: async () => {
      await store?.write('clear');
      if (active.current === store) {
        setLoaded(value => value && {...value, records: []});
      }
    },
  };
}
