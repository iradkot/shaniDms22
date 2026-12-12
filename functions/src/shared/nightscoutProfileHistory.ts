/**
 * Shared by the app and the web proxy. Keep this module independent of their
 * network and credential code. Nightscout v1 sorts profiles newest first.
 */
type Profile = Record<string, unknown> & {startDate: string};
type HistoryError = (message: string, incomplete: boolean) => Error;

const effective = (row: Profile): number => Date.parse(row.startDate);
const iso = (ms: number): string => new Date(ms).toISOString();

// Profile uploads can change between a probe and a follow-up read. Retain
// any missing evidence so the existing decoder can reject a schedule conflict
// while ignoring differences in unrelated metadata.
const includeProbe = (rows: Profile[], probe: Profile[]): Profile[] => {
  const at = effective(probe[0]!);
  const seen = new Set(
    rows.filter(row => effective(row) === at).map(row => JSON.stringify(row)),
  );
  return [...rows, ...probe.filter(row => !seen.has(JSON.stringify(row)))];
};

export const readNightscoutProfileHistory = async (
  startMs: number,
  throughMs: number,
  request: (query: string) => Promise<unknown>,
  error: HistoryError = message => new Error(message),
): Promise<Profile[]> => {
  if (
    ![startMs, throughMs].every(ms =>
      Number.isFinite(new Date(ms).getTime()),
    ) ||
    throughMs < startMs
  ) {
    throw error('Invalid basal profile history range.', false);
  }

  const read = async (
    count: number,
    until: number,
    from?: number,
    wholeSecond = false,
  ): Promise<Profile[]> => {
    const lower =
      from === undefined ? '' : `find[startDate][$gte]=${iso(from)}&`;
    const upper = wholeSecond ? iso(until).replace('.000Z', 'Z') : iso(until);
    const rows = await request(
      `${lower}find[startDate][$lte]=${upper}&count=${count}`,
    );
    if (
      !Array.isArray(rows) ||
      rows.length > count ||
      rows.some(row => {
        if (!row || typeof row.startDate !== 'string') {
          return true;
        }
        const ms = effective(row);
        return (
          !Number.isFinite(ms) ||
          ms > until ||
          (from !== undefined && ms < from)
        );
      })
    ) {
      throw error(
        from === until
          ? 'Invalid same-time basal profile history response.'
          : 'Invalid basal profile history response.',
        false,
      );
    }
    return rows;
  };

  const latest = async (cutoff: number): Promise<Profile[]> => {
    const probe = await read(2, cutoff);
    const [first, second] = probe;
    if (!first || !second || effective(first) > effective(second)) {
      return probe.slice(0, 1);
    }
    const at = effective(first);
    if (at < effective(second)) {
      throw error('Invalid latest basal profile history response.', false);
    }

    // String ordering puts Loop's :00Z after :00.000Z. Include both forms
    // for tied uploads, but verify every row parses to that exact instant.
    const seconds = iso(at).replace('.000Z', 'Z');
    const wholeSecond = probe.some(row => row.startDate === seconds);
    for (const count of [100, 200, 400, 800, 1000]) {
      const tied = await read(count, at, at, wholeSecond);
      if (tied.length < 2) {
        throw error('Invalid same-time basal profile history response.', false);
      }
      if (tied.length < count) {
        return includeProbe(tied, probe);
      }
    }
    throw error('Incomplete same-time basal profile history.', true);
  };

  const newest = await latest(throughMs);
  if (!newest[0] || effective(newest[0]) <= startMs) {
    return newest;
  }
  const newestMs = effective(newest[0]);
  // A separate <= :00.000Z probe can miss :00Z at midnight. Include the
  // boundary in the updates and fall back to an older carry-in only if needed.
  for (const count of [100, 1000, 10000]) {
    const updates = await read(count, throughMs, startMs);
    if (updates.length === count) {
      continue;
    }
    if (!updates.some(row => effective(row) === newestMs)) {
      throw error('Incomplete effective profile history.', true);
    }
    const history = includeProbe(updates, newest);
    if (updates.some(row => effective(row) === startMs)) {
      return history;
    }
    const carry = await latest(startMs);
    return carry.length ? [...carry, ...history] : [];
  }
  throw error('Incomplete basal profile history range.', true);
};
