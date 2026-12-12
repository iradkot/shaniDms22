/** Narrow decoded values without coercion. Nightscout numeric strings use their own parser. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

export const finiteNumberOrNull = (value: unknown): number | null =>
  finiteNumber(value) ?? null;
