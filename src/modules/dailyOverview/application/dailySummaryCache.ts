import {isRecord} from '../../shared/values';
import {sameThresholds} from '../../trends';
import type {
  DailySummaryCache,
  DailySummaryQuery,
  DailySummaryStorage,
} from '../contracts';
import {isCachedDailyOverview} from '../domain/cachedOverview';
import type {DailyOverview} from '../domain/overview';

const VERSION = 1;
const MAX_DAYS = 14;
const RETENTION_MS = MAX_DAYS * 24 * 60 * 60 * 1000;

interface Entry {
  readonly overview: DailyOverview;
  readonly expectedSampleIntervalMs: number;
  readonly savedAtMs: number;
}

/** One small aggregate per day. Never persist the glucose samples or treatments. */
export function createDailySummaryCache(
  storage?: DailySummaryStorage,
): DailySummaryCache {
  const days = new Map<number, Entry>();
  let hydration: Promise<void> | undefined;
  let pending = Promise.resolve();
  const active = () => !storage || storage.isCurrent();

  const remember = (entry: Entry) => {
    const day = entry.overview.period.startMs;
    const existing = days.get(day);
    if (existing && existing.savedAtMs > entry.savedAtMs) {
      return;
    }
    days.delete(day);
    days.set(day, entry);
    if (days.size > MAX_DAYS) {
      const oldest = [...days.values()].reduce((a, b) =>
        a.savedAtMs <= b.savedAtMs ? a : b,
      );
      days.delete(oldest.overview.period.startMs);
    }
  };

  const load = async (nowMs: number) => {
    if (!storage || !active()) {
      return;
    }
    const raw = await storage.read();
    if (!raw || !active()) {
      return;
    }
    const saved: unknown = JSON.parse(raw);
    if (
      !isRecord(saved) ||
      saved.version !== VERSION ||
      saved.scopeKey !== storage.scopeKey ||
      saved.productUserId !== storage.productUserId ||
      !Array.isArray(saved.days) ||
      saved.days.length > MAX_DAYS
    ) {
      return;
    }
    for (const item of saved.days) {
      if (
        !isRecord(item) ||
        !isCachedDailyOverview(item.overview) ||
        typeof item.savedAtMs !== 'number' ||
        !Number.isFinite(item.savedAtMs) ||
        item.savedAtMs > nowMs ||
        item.overview.period.endMs <= nowMs - RETENTION_MS ||
        item.overview.observedPeriod?.endMs !==
          Math.min(item.overview.period.endMs, item.savedAtMs) ||
        typeof item.expectedSampleIntervalMs !== 'number' ||
        !Number.isFinite(item.expectedSampleIntervalMs) ||
        item.expectedSampleIntervalMs <= 0 ||
        days.has(item.overview.period.startMs)
      ) {
        continue;
      }
      remember({
        overview: item.overview,
        savedAtMs: item.savedAtMs,
        expectedSampleIntervalMs: item.expectedSampleIntervalMs,
      });
    }
  };

  // Hydrate all recent summaries in one read, alongside the first live request.
  const hydrate = (nowMs: number) =>
    (hydration ??= load(nowMs).catch(() => undefined));

  const peek = (query: DailySummaryQuery) => {
    const entry = days.get(query.period.startMs);
    if (
      !entry ||
      !active() ||
      entry.savedAtMs > query.asOfMs ||
      entry.savedAtMs < query.asOfMs - RETENTION_MS ||
      entry.expectedSampleIntervalMs !== query.expectedSampleIntervalMs ||
      entry.overview.period.endMs !== query.period.endMs ||
      (entry.overview.isPartialDay && query.asOfMs >= query.period.endMs) ||
      !sameThresholds(entry.overview.thresholds, query.thresholds)
    ) {
      return undefined;
    }
    return entry.overview;
  };

  return {
    peek,
    async restore(query) {
      await hydrate(query.asOfMs);
      return peek(query);
    },
    async save(overview, expectedSampleIntervalMs, asOfMs) {
      if (!active() || overview.glucoseFreshness.kind === 'stale') {
        return;
      }
      remember({overview, expectedSampleIntervalMs, savedAtMs: asOfMs});
      if (!storage || overview.period.endMs <= asOfMs - RETENTION_MS) {
        return;
      }
      const ready = hydrate(asOfMs);
      pending = pending
        .then(async () => {
          await ready;
          if (storage.isCurrent()) {
            await storage.write(
              JSON.stringify({
                version: VERSION,
                productUserId: storage.productUserId,
                scopeKey: storage.scopeKey,
                days: [...days.values()].filter(
                  entry => entry.overview.period.endMs > asOfMs - RETENTION_MS,
                ),
              }),
            );
          }
        })
        .catch(() => undefined);
      return pending;
    },
  };
}
