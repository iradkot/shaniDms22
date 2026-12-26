import {formatISO} from 'date-fns';
import {getBasalProfileHistoryFromNightscout} from '../../../api/apiRequests';
import {finiteNumberOrNull, isRecord} from '../../../modules/shared/values';
import {runAiAnalystTool} from '../../../services/aiAnalyst/aiAnalystLocalTools';
import type {AiWorkspaceScope} from '../../../services/aiMemory/aiWorkspaceScope';
import {
  createChatProfileInsight,
  decodeChatProfile,
  profileDescription,
} from '../../../services/personalChat/profile';
import {RequestAbortError} from '../../../utils/requestAbortScope';
import {assertChatWorkspace} from './nativeChatData';

const description = [
  'Rolling 24-hour periods ending now, days integer 1–30.',
  profileDescription,
  'lows / highs: detected CGM episodes. settings: dates and categories of past profile changes.',
  'compare: glucose statistics vs preceding equal period. agp: time-of-day, meal and Loop comparisons vs preceding equal period.',
  'Minimum 7 days for patterns (hourly glucose), overnight (night glucose) and meals (post-meal responses).',
].join(' ');

const unavailable = () => new Error('Historical insight unavailable.');
const rows = (value: unknown, limit: number) =>
  Array.isArray(value) ? value.slice(0, limit).filter(isRecord) : [];

// Project only named measurements. Never forward arbitrary result objects, typed
// notes, profile names, usernames, IDs, inferred drivers or treatment advice.
const metrics = (value: unknown, ...keys: string[]) =>
  isRecord(value) ? Object.fromEntries(keys.map(key => [key, finiteNumberOrNull(value[key])])) : null;
const localInstant = (value: unknown) => {
  const ms = typeof value === 'string' && value.length <= 32 ? Date.parse(value) : value;
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms <= Date.now() ? formatISO(ms) : null;
};
const range = (value: unknown) =>
  isRecord(value) ? {start: localInstant(value.startMs), end: localInstant(value.endMs)} : null;
const changeTypes = new Set([
  'basal',
  'isf',
  'dia',
  'carb_ratio',
  'target_low',
  'target_high',
  'profile_switch',
]);
const mealTypes = new Set(['breakfast', 'lunch', 'dinner', 'snack']);
const segment = (value: unknown) =>
  metrics(
    value,
    'startMinute',
    'endMinute',
    'sampleCount',
    'medianBg',
    'p10',
    'p90',
    'tirPct',
    'lowPct',
    'highPct',
  );
const loop = (value: unknown) =>
  metrics(value, 'knownCoveragePct', 'openPct', 'closedPct', 'openTirPct', 'closedTirPct');
const stats = (value: unknown) =>
  metrics(value, 'count', 'avgBg', 'sdBg', 'cv', 'tirPercent', 'hypoPercent', 'hyperPercent');

export const createNativeChatInsights = (workspace: AiWorkspaceScope, assertCurrentSource: () => void) => ({
  description,
  async read(name: string, days: number, signal: AbortSignal): Promise<unknown> {
    if (
      !Number.isInteger(days) ||
      days < 1 ||
      days > 30 ||
      (days < 7 && ['patterns', 'overnight', 'meals'].includes(name))
    ) {
      throw unavailable();
    }
    const query = async (
      tool: Parameters<typeof runAiAnalystTool>[1],
      args: Record<string, unknown>,
    ): Promise<Record<string, unknown>> => {
      // Legacy readers have no signal parameter. Discard their results after
      // cancellation or a source change, even when the request has succeeded.
      const assertActive = () => {
        if (signal.aborted) {
          throw new RequestAbortError('cancelled');
        }
        assertCurrentSource();
        assertChatWorkspace(workspace);
      };
      assertActive();
      const response = await runAiAnalystTool(workspace, tool, args);
      assertActive();
      if (!response.ok || !isRecord(response.result)) {
        throw unavailable();
      }
      return response.result;
    };

    switch (name) {
      case 'profile':
        return createChatProfileInsight({
          assertCurrentSource: () => {
            assertCurrentSource();
            assertChatWorkspace(workspace);
          },
          readProfiles: async (start, through) => {
            const records = await getBasalProfileHistoryFromNightscout(
              new Date(start),
              new Date(through),
            );
            return records.map(record => {
              const profile = decodeChatProfile(record);
              if (!profile) {
                throw unavailable();
              }
              return profile;
            });
          },
        }).read(name, days, signal);
      case 'patterns':
      case 'overnight': {
        const result = await query('getGlucosePatterns', {
          daysBack: days,
          focusTime: name === 'overnight' ? 'overnight' : 'all',
        });
        return {
          range: range(result.range),
          sampleCount: finiteNumberOrNull(result.sampleCount),
          stats: metrics(result.stats, 'avgBg', 'sdBg', 'cv', 'minBg', 'maxBg'),
          localHours: rows(result.hourlyAverages, 24).map(row =>
            metrics(row, 'hour', 'count', 'avgBg', 'minBg', 'maxBg'),
          ),
        };
      }
      case 'lows':
      case 'highs': {
        const result = await query('getGlycemicEvents', {
          rangeDays: days,
          kind: name === 'lows' ? 'hypo' : 'hyper',
          maxEvents: 24,
        });
        return {
          range: range(result.range),
          operator: name === 'lows' ? '<=' : '>',
          thresholdMgdl: finiteNumberOrNull(result.thresholdMgdl),
          detectedCount: finiteNumberOrNull(result.totalCount),
          note: 'Observed episodes only. Unknown CGM coverage. No detections cannot rule out missing events.',
          examplesTruncated: result.truncated === true,
          examples: rows(result.events, 24).map(row => ({
            start: localInstant(row.startMs),
            end: localInstant(row.endMs),
            ...(name === 'lows'
              ? metrics(row, 'nadirMgdl', 'minutesLow')
              : metrics(row, 'peakMgdl', 'minutesHigh')),
          })),
        };
      }
      case 'settings': {
        const result = await query('getSettingsChangeHistory', {daysBack: days});
        // This legacy reader returns an empty list even after a network failure.
        const events = rows(result.events, 20);
        if (!events.length) {
          throw unavailable();
        }
        return {
          note: 'Up to 20 observed changes. Profile history may be incomplete.',
          events: events.map(row => ({
            date: localInstant(row.date),
            types: Array.isArray(row.changeTypes)
              ? row.changeTypes.slice(0, 7).filter(type => changeTypes.has(type))
              : [],
          })),
        };
      }
      case 'meals': {
        const result = await query('analyzeMealResponses', {daysBack: days});
        if (
          !isRecord(result.availability) ||
          result.availability.treatments !== 'available' ||
          !finiteNumberOrNull(result.mealCount)
        ) {
          throw unavailable();
        }
        return {
          range: range(result.range),
          matchedCarbEntries: finiteNumberOrNull(result.mealCount),
          averages: metrics(result.averages, 'avgRiseMgdl', 'avgPeakMgdl', 'avgCarbsG'),
          note: 'Observed peaks within 3 hours of logged carbs. Coverage may be partial. Meal labels inferred from time.',
          examples: rows(result.recentMeals, 10).map(row => ({
            date: localInstant(row.date),
            type: typeof row.type === 'string' && mealTypes.has(row.type) ? row.type : null,
            ...metrics(row, 'carbsG', 'bgAtMeal', 'peakBg', 'riseMgdl'),
          })),
        };
      }
      case 'compare':
      case 'agp': {
        const end = Date.now();
        const duration = days * 86_400_000;
        // The legacy reader includes both time boundaries.
        const instant = (ms: number) => new Date(ms).toISOString();
        const periods = {
          period1Start: instant(end - 2 * duration + 1),
          period1End: instant(end - duration),
          period2Start: instant(end - duration + 1),
          period2End: instant(end),
        };
        if (name === 'compare') {
          const result = await query('comparePeriods', periods);
          return {
            periods,
            targetMgdl: metrics(result.tirThresholdsUsed, 'targetMin', 'targetMax'),
            previous: stats(result.period1),
            recent: stats(result.period2),
          };
        }
        const result = await query('analyzeAgpPeriodComparison', periods);
        const modes = isRecord(result.loopMode) ? result.loopMode : undefined;
        const sources = isRecord(result.availability) ? result.availability : undefined;
        const freshMeals = [sources?.current, sources?.previous].every(
          source => isRecord(source) && source.treatments === 'available',
        );
        return {
          periods,
          quality: metrics(result.dataQuality, 'currentCoveragePct', 'previousCoveragePct'),
          loop: {previous: loop(modes?.previous), current: loop(modes?.current)},
          segments: rows(result.topSegments, 6).map(row => ({
            previous: segment(row.previous),
            current: segment(row.current),
          })),
          meals: !freshMeals
            ? null
            : rows(result.meals, 4).map(row => ({
                type: typeof row.mealType === 'string' && mealTypes.has(row.mealType) ? row.mealType : null,
                ...metrics(
                  row,
                  'currentCount',
                  'previousCount',
                  'currentAvgRise',
                  'previousAvgRise',
                  'currentAvgCarbs',
                  'previousAvgCarbs',
                ),
              })),
        };
      }
      default:
        throw unavailable();
    }
  },
});
