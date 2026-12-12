import {isRecord} from '../../modules/shared/values';
export type UnknownRecord = Readonly<Record<string, unknown>>;

export {isRecord};

export const finiteNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

/** Older journal events may carry Unix seconds instead of milliseconds. */
export const timestampMs = (value: unknown): number | undefined => {
  const numeric = finiteNumber(value);
  if (numeric !== undefined && numeric > 0) {
    const milliseconds = numeric < 100_000_000_000 ? numeric * 1000 : numeric;
    return Number.isSafeInteger(Math.trunc(milliseconds))
      ? Math.trunc(milliseconds)
      : undefined;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const parsed = Date.parse(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
};

export const eventTimestamp = (record: UnknownRecord): number | undefined =>
  timestampMs(record.date) ??
  timestampMs(record.mills) ??
  timestampMs(record.timestamp) ??
  timestampMs(record.created_at) ??
  timestampMs(record.createdAt);

export const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
