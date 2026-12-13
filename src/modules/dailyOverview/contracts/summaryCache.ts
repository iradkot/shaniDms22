import type {TrendsRangeThresholds} from '../../trends';
import type {DailyOverview} from '../domain/overview';
import type {DailyOverviewPeriod} from './dataSource';

/** The host binds this storage to one active account and glucose source. */
export interface DailySummaryStorage {
  readonly scopeKey: string;
  readonly productUserId: string;
  isCurrent(): boolean;
  read(): Promise<string | null>;
  write(serialized: string): Promise<void>;
}

export interface DailySummaryQuery {
  readonly period: DailyOverviewPeriod;
  readonly thresholds: TrendsRangeThresholds;
  readonly expectedSampleIntervalMs: number;
  readonly asOfMs: number;
}

export interface DailySummaryCache {
  peek(query: DailySummaryQuery): DailyOverview | undefined;
  restore(query: DailySummaryQuery): Promise<DailyOverview | undefined>;
  save(
    overview: DailyOverview,
    expectedSampleIntervalMs: number,
    asOfMs: number,
  ): Promise<void>;
}
