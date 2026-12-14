import {isRecord} from '../../modules/shared/values';
import {parseNightscoutTimestampMs} from '../../utils/nightscoutTimestamp';
import {basalScheduleSeconds} from '../insulin/estimatedBasalProfile';
import {parseInsulinNumber} from '../insulin/recordedInsulin';

const fields = {
  carbRatio: 'carbratio',
  isf: 'sens',
  basal: 'basal',
  targetLow: 'target_low',
  targetHigh: 'target_high',
} as const;
export const scheduleKeys = Object.keys(fields) as (keyof typeof fields)[];
type Field = keyof typeof fields;
type Entry = {from: string; value: number};
type Schedule = readonly Entry[];

export interface ChatProfile {
  readonly effectiveFromMs: number;
  readonly timeZone: string | null;
  readonly units: Record<Field, string | null>;
  readonly schedules: Partial<Record<Field, Schedule>>;
  readonly diaHours: number | null;
  readonly overrideRecorded: boolean;
}

const glucoseUnit = (value: unknown) => {
  switch (typeof value === 'string' && value.trim().toLowerCase()) {
    case 'mg/dl':
    case 'mgdl':
      return 'mg/dL';
    case 'mmol/l':
    case 'mmol':
      return 'mmol/L';
    default:
      return null;
  }
};

// Never forward a user-supplied arbitrary string as a zone label.
const scheduleZone = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value || value.length > 64) {
    return null;
  }
  if (/^(?:GMT|UTC)?[+-](?:[01]?\d|2[0-3])(?::[0-5]\d)?$/i.test(value)) {
    return value.toUpperCase();
  }
  try {
    return (
      new Intl.DateTimeFormat('en-US', {
        timeZone: value.replace(/^ETC\//, 'Etc/'),
      }).resolvedOptions().timeZone ?? null
    );
  } catch {
    return null;
  }
};

function schedule(rows: unknown, field: Field): Schedule | undefined {
  if (!Array.isArray(rows) || !rows.length || rows.length > 96) {
    return;
  }
  const entries = new Map<number, number>();
  for (const row of rows) {
    if (!isRecord(row)) {
      return;
    }
    const at = basalScheduleSeconds(row.time, row.timeAsSeconds);
    const value = parseInsulinNumber(row.value);
    if (
      at === undefined ||
      entries.has(at) ||
      value === undefined ||
      (value === 0 && field !== 'basal')
    ) {
      return;
    }
    entries.set(at, value);
  }
  if (!entries.has(0)) {
    return;
  }
  const result: Entry[] = [];
  for (const [at, value] of [...entries].sort(([a], [b]) => a - b)) {
    if (result[result.length - 1]?.value !== value) {
      const from = new Date(at * 1000)
        .toISOString()
        .slice(11, at % 60 ? 19 : 16);
      result.push({from, value});
    }
  }
  return result;
}

/** Whitelist the recorded default schedule. No profile names, notes, IDs or device fields. */
export function decodeChatProfile(raw: unknown): ChatProfile | null {
  if (
    !isRecord(raw) ||
    !isRecord(raw.store) ||
    typeof raw.defaultProfile !== 'string' ||
    !raw.defaultProfile.trim() ||
    !Object.prototype.hasOwnProperty.call(raw.store, raw.defaultProfile) ||
    raw.deleted === true ||
    raw.isValid === false
  ) {
    return null;
  }
  const effectiveFromMs = parseNightscoutTimestampMs(raw.startDate);
  const profile = raw.store[raw.defaultProfile];
  if (!Number.isFinite(effectiveFromMs) || !isRecord(profile)) {
    return null;
  }
  const glucose = glucoseUnit(profile.units ?? raw.units);
  const verifiedGlucose =
    raw.units == null || glucoseUnit(raw.units) === glucose ? glucose : null;
  const units = {
    carbRatio: 'g/U',
    isf: verifiedGlucose ? verifiedGlucose + '/U' : null,
    basal: 'U/h',
    targetLow: verifiedGlucose,
    targetHigh: verifiedGlucose,
  };
  const schedules: ChatProfile['schedules'] = {};
  for (const key of scheduleKeys) {
    const entries = units[key] && schedule(profile[fields[key]], key);
    if (entries) {
      schedules[key] = entries;
    }
  }
  if (!Object.keys(schedules).length) {
    return null;
  }
  return {
    effectiveFromMs,
    timeZone: scheduleZone(profile.timezone ?? raw.timezone),
    units,
    schedules,
    diaHours: parseInsulinNumber(profile.dia) || null,
    overrideRecorded:
      isRecord(raw.loopSettings) && raw.loopSettings.scheduleOverride != null,
  };
}
