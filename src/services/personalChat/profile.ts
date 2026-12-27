import {formatISO} from 'date-fns';
import {RequestAbortError} from '../../utils/requestAbortScope';
import {scheduleKeys, type ChatProfile} from './profileSchedule';

export {decodeChatProfile, type ChatProfile} from './profileSchedule';

export const profileDescription =
  'profile: latest recorded Nightscout default Loop schedules and dated numerical differences by time slot over days (1–30). Not live pump settings.';

interface ProfilePort {
  readProfiles(
    startMs: number,
    throughMs: number,
    signal: AbortSignal,
  ): Promise<readonly ChatProfile[]>;
  assertCurrentSource(): void;
  now?: () => number;
}

const unavailable = () => new Error('Profile history unavailable.');
const maxChanges = 40;

// A moved breakpoint can affect a shorter interval than either original slot.
// Evaluate both step schedules at the union of their boundaries.
function differences(before: ChatProfile, after: ChatProfile) {
  const effectiveFrom = formatISO(after.effectiveFromMs);
  const result = [];
  for (const field of scheduleKeys) {
    const a = before.schedules[field];
    const b = after.schedules[field];
    const unit = after.units[field];
    if (
      !a ||
      !b ||
      !unit ||
      unit !== before.units[field] ||
      !before.timeZone ||
      before.timeZone !== after.timeZone
    ) {
      continue;
    }
    let i = 0;
    let j = 0;
    let from = '00:00';
    while (from !== '24:00') {
      const nextA = a[i + 1]?.from ?? '24:00';
      const nextB = b[j + 1]?.from ?? '24:00';
      const until = nextA < nextB ? nextA : nextB;
      const previous = a[i]!.value;
      const recorded = b[j]!.value;
      if (previous !== recorded) {
        result.push({
          effectiveFrom,
          field,
          from,
          until,
          timeZone: after.timeZone,
          unit,
          previous,
          recorded,
          delta: Number((recorded - previous).toPrecision(12)),
        });
      }
      if (until === nextA) {
        i++;
      }
      if (until === nextB) {
        j++;
      }
      from = until;
    }
  }
  if (before.diaHours && after.diaHours && before.diaHours !== after.diaHours) {
    result.push({
      effectiveFrom,
      field: 'diaHours',
      unit: 'h',
      previous: before.diaHours,
      recorded: after.diaHours,
    });
  }
  return result;
}

export function createChatProfileInsight(port: ProfilePort) {
  return {
    description: profileDescription,
    async read(name: string, days: number, signal: AbortSignal) {
      if (
        name !== 'profile' ||
        !Number.isInteger(days) ||
        days < 1 ||
        days > 30
      ) {
        throw unavailable();
      }
      const through = (port.now ?? Date.now)();
      const start = through - days * 86_400_000;
      const assertActive = () => {
        if (signal.aborted) {
          throw new RequestAbortError('cancelled');
        }
        port.assertCurrentSource();
      };
      const load = async (from: number) => {
        assertActive();
        let records: readonly ChatProfile[];
        try {
          records = await port.readProfiles(from, through, signal);
        } catch (error) {
          // A failed range or an unreadable older upload need not hide the
          // latest snapshot. Never retry cancellation or a changed source.
          assertActive();
          if (
            from === through ||
            error instanceof RequestAbortError ||
            (error instanceof Error && error.name === 'AbortError')
          ) {
            throw error;
          }
          return [];
        }
        assertActive();
        const unique = new Map<number, ChatProfile>();
        for (const record of records) {
          const at = record.effectiveFromMs;
          const prior = unique.get(at);
          if (
            at > through ||
            (prior && JSON.stringify(prior) !== JSON.stringify(record))
          ) {
            throw unavailable();
          }
          unique.set(at, record);
        }
        return [...unique.values()].sort(
          (a, b) => a.effectiveFromMs - b.effectiveFromMs,
        );
      };

      // A missing carry-in also gives us no rows. Re-read the end instant
      // using the same tie-aware transport. Never backfill earlier settings.
      let history = await load(start);
      const latestOnly = !history.length;
      if (latestOnly) {
        history = await load(through);
      }
      const first = history[0];
      const latest = history[history.length - 1];
      if (!first || !latest || (latestOnly && history.length !== 1)) {
        throw unavailable();
      }
      const {effectiveFromMs, ...snapshot} = latest;
      const changes = [];
      let incomplete = latestOnly || first.effectiveFromMs > start;
      for (let i = history.length - 1; i >= 0; i--) {
        const current = history[i]!;
        incomplete ||=
          !current.timeZone ||
          current.diaHours == null ||
          current.timeZone !== latest.timeZone ||
          current.units.isf !== latest.units.isf ||
          scheduleKeys.some(key => !current.schedules[key]);
        if (
          i > 0 &&
          current.effectiveFromMs > start &&
          changes.length <= maxChanges
        ) {
          changes.push(...differences(history[i - 1]!, current));
        }
      }
      return {
        source: 'Nightscout default profile records',
        note: 'Saved defaults only. Live Loop settings, temporary overrides, delivered insulin and effects cannot be inferred. Changes use profile clock [from, until). Never assume missing fields are zero or unchanged.',
        range: {start: formatISO(start), through: formatISO(through)},
        baselineEffectiveFrom:
          !latestOnly && first.effectiveFromMs <= start
            ? formatISO(first.effectiveFromMs)
            : null,
        latest: {effectiveFrom: formatISO(effectiveFromMs), ...snapshot},
        latestOnly,
        comparisonIncomplete: incomplete,
        changesTruncated: changes.length > maxChanges,
        changes: changes.slice(0, maxChanges),
      };
    },
  };
}
