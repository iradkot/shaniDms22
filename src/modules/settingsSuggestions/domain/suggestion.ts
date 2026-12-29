import {isRecord} from '../../shared/values';
import {TUNE_MAX_RATIO, TUNE_MIN_RATIO, type TuneResult} from './autotune';
import {
  sanitizeSettingsSimulation,
  type SettingsSimulation,
} from './simulationTypes';

export type SettingsSuggestionLimit =
  | 'fewDays'
  | 'noCarbs'
  | 'fewMeals'
  | 'fewCorrections'
  | 'capped'
  | 'unannounced';
const LIMITS: readonly SettingsSuggestionLimit[] = [
  'fewDays',
  'noCarbs',
  'fewMeals',
  'fewCorrections',
  'capped',
  'unannounced',
];

export interface SuggestedBlock {
  /** Local clock, HH:MM. `until` may be 24:00. */
  readonly from: string;
  readonly until: string;
  readonly current: number;
  readonly suggested: number;
}

/**
 * What the chat shows and stores. Every number is computed on the device from
 * recorded history. Nothing here is written by a language model.
 */
export interface SettingsSuggestion {
  readonly startDate: string;
  readonly endDate: string;
  readonly daysUsed: number;
  readonly daysRequested: number;
  /** U/h, rounded to the 0.05 step a pump accepts. */
  readonly basal: readonly SuggestedBlock[];
  /** U per day from the hourly schedule. */
  readonly dailyBasal: {readonly current: number; readonly suggested: number};
  readonly isfUnit: 'mg/dL/U' | 'mmol/L/U';
  readonly isf: readonly SuggestedBlock[];
  readonly isfSamples: number;
  /** g/U */
  readonly carbRatio: readonly SuggestedBlock[];
  readonly meals: number;
  readonly limits: readonly SettingsSuggestionLimit[];
  /** Short factual sentences on why, in both languages. Computed locally. */
  readonly why?: {readonly en: readonly string[]; readonly he: readonly string[]};
  /** A model of the average day under the suggested settings. */
  readonly simulation?: SettingsSimulation;
}

/**
 * Sensor noise alone moves sensitivity and carb ratio by about 5% in a
 * simulated closed loop, so a smaller change is not shown as a suggestion.
 */
export const MIN_RATIO_CHANGE = 0.07;

const MMOL = 18.0182;
const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(
    minutes % 60,
  ).padStart(2, '0')}`;
const step = (value: number, size: number) =>
  Number((Math.round(value / size) * size).toFixed(2));

function blocks(
  slots: readonly {minutes: number; current: number; suggested: number}[],
): SuggestedBlock[] {
  const result: SuggestedBlock[] = [];
  slots.forEach((slot, index) => {
    const until = clock(slots[index + 1]?.minutes ?? 1440);
    const last = result[result.length - 1];
    if (
      last &&
      last.current === slot.current &&
      last.suggested === slot.suggested
    ) {
      result[result.length - 1] = {...last, until};
    } else {
      result.push({
        from: clock(slot.minutes),
        until,
        current: slot.current,
        suggested: slot.suggested,
      });
    }
  });
  return result;
}

export function buildSettingsSuggestion(
  tuned: TuneResult,
  period: {startDate: string; endDate: string},
  isfUnit: SettingsSuggestion['isfUnit'],
): SettingsSuggestion {
  const basal = tuned.basal.map(hour => ({
    minutes: hour.hour * 60,
    current: step(hour.current, 0.05) || hour.current,
    // A running basal is never rounded down to nothing.
    suggested:
      hour.current > 0
        ? Math.max(0.05, step(hour.suggested, 0.05))
        : 0,
  }));
  const isfStep = isfUnit === 'mmol/L/U' ? 0.1 : 1;
  const shown = (multiplier: number) =>
    Math.abs(multiplier - 1) < MIN_RATIO_CHANGE ? 1 : multiplier;
  const isfShown = shown(tuned.isf.multiplier);
  const crShown = shown(tuned.carbRatio.multiplier);
  const inUnit = (value: number) =>
    isfUnit === 'mmol/L/U' ? value / MMOL : value;
  const capped =
    tuned.basal.some(
      hour =>
        hour.current > 0 &&
        (hour.suggested <= hour.current * TUNE_MIN_RATIO * 1.001 ||
          hour.suggested >= hour.current * TUNE_MAX_RATIO * 0.999),
    ) ||
    [crShown, 1 / isfShown].some(
      ratio =>
        ratio <= TUNE_MIN_RATIO * 1.001 || ratio >= TUNE_MAX_RATIO * 0.999,
    );
  const limits: SettingsSuggestionLimit[] = [];
  if (tuned.daysUsed < 7) {
    limits.push('fewDays');
  }
  if (!tuned.carbEntries) {
    limits.push('noCarbs');
  } else if (tuned.carbRatio.meals < 5) {
    limits.push('fewMeals');
  }
  if (tuned.isf.samples < 40) {
    limits.push('fewCorrections');
  }
  if (capped) {
    limits.push('capped');
  }
  // Unlogged meals read as a need for basal well before they dominate.
  if (tuned.counts.unannounced > 0.2 * tuned.counts.basal) {
    limits.push('unannounced');
  }
  const sum = (key: 'current' | 'suggested') =>
    Number(basal.reduce((total, hour) => total + hour[key], 0).toFixed(2));
  return {
    ...period,
    daysUsed: tuned.daysUsed,
    daysRequested: tuned.daysRequested,
    basal: blocks(basal),
    dailyBasal: {current: sum('current'), suggested: sum('suggested')},
    isfUnit,
    isf: blocks(
      tuned.isf.slots.map(slot => ({
        minutes: slot.minutes,
        current: step(inUnit(slot.current), isfStep),
        suggested: step(inUnit(slot.current * isfShown), isfStep),
      })),
    ),
    isfSamples: tuned.isf.samples,
    carbRatio: blocks(
      tuned.carbRatio.slots.map(slot => ({
        minutes: slot.minutes,
        current: step(slot.current, 0.1),
        suggested: step(slot.current * crShown, 0.1),
      })),
    ),
    meals: tuned.carbRatio.meals,
    limits,
  };
}

const date = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const time = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(value);
const amount = (value: unknown, max: number): value is number =>
  typeof value === 'number' && value >= 0 && value <= max;
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

function storedBlocks(
  value: unknown,
  max: number,
  maxLength: number,
  /** Lowest and highest suggested/current the engine can produce. */
  low: number,
  high: number,
  /** One display step, for rounding. */
  slack: number,
): SuggestedBlock[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > maxLength) {
    return;
  }
  const result: SuggestedBlock[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !time(item.from) ||
      !time(item.until) ||
      item.from >= item.until ||
      !amount(item.current, max) ||
      !amount(item.suggested, max) ||
      // A stored card can never show more than the engine may suggest.
      item.suggested > item.current * high + slack + 1e-9 ||
      item.suggested < item.current * low - slack - 1e-9 ||
      (item.current === 0 && item.suggested !== 0) ||
      (result.length
        ? result[result.length - 1]!.until !== item.from
        : item.from !== '00:00')
    ) {
      return;
    }
    result.push({
      from: item.from,
      until: item.until,
      current: item.current,
      suggested: item.suggested,
    });
  }
  return result[result.length - 1]!.until === '24:00' ? result : undefined;
}

const sentences = (value: unknown): string[] | undefined =>
  Array.isArray(value) &&
  value.length <= 8 &&
  value.every(line => typeof line === 'string' && line.length <= 320)
    ? (value as string[])
    : undefined;

/** Validate a stored card field by field. Anything unexpected drops it. */
export function sanitizeSettingsSuggestion(
  value: unknown,
): SettingsSuggestion | undefined {
  if (!isRecord(value) || !isRecord(value.dailyBasal)) {
    return;
  }
  const basal = storedBlocks(
    value.basal,
    35,
    24,
    TUNE_MIN_RATIO,
    TUNE_MAX_RATIO,
    0.05,
  );
  const isfUnit = value.isfUnit;
  const isf = storedBlocks(
    value.isf,
    1000,
    48,
    1 / TUNE_MAX_RATIO,
    1 / TUNE_MIN_RATIO,
    isfUnit === 'mmol/L/U' ? 0.1 : 1,
  );
  const carbRatio = storedBlocks(
    value.carbRatio,
    300,
    48,
    TUNE_MIN_RATIO,
    TUNE_MAX_RATIO,
    0.1,
  );
  const {current, suggested} = value.dailyBasal;
  const en = isRecord(value.why) ? sentences(value.why.en) : undefined;
  const he = isRecord(value.why) ? sentences(value.why.he) : undefined;
  const why = en && he ? {en, he} : undefined;
  const simulation = sanitizeSettingsSimulation(value.simulation);
  if (
    !basal ||
    !isf ||
    !carbRatio ||
    (isfUnit !== 'mg/dL/U' && isfUnit !== 'mmol/L/U') ||
    !date(value.startDate) ||
    !date(value.endDate) ||
    value.startDate > value.endDate ||
    !count(value.daysUsed) ||
    !count(value.daysRequested) ||
    value.daysUsed < 2 ||
    value.daysUsed > value.daysRequested ||
    value.daysRequested > 31 ||
    !count(value.isfSamples) ||
    !count(value.meals) ||
    !amount(current, 840) ||
    !amount(suggested, 840) ||
    !Array.isArray(value.limits)
  ) {
    return;
  }
  return {
    startDate: value.startDate,
    endDate: value.endDate,
    daysUsed: value.daysUsed,
    daysRequested: value.daysRequested,
    basal,
    dailyBasal: {current, suggested},
    isfUnit,
    isf,
    isfSamples: value.isfSamples,
    carbRatio,
    meals: value.meals,
    limits: LIMITS.filter(limit => (value.limits as unknown[]).includes(limit)),
    ...(why ? {why} : {}),
    ...(simulation ? {simulation} : {}),
  };
}

const changed = (block: SuggestedBlock) => block.current !== block.suggested;
export const changePercent = (block: SuggestedBlock) =>
  block.current > 0
    ? Math.round(((block.suggested - block.current) / block.current) * 100)
    : 0;
export const signed = (percent: number) =>
  `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${Math.abs(percent)}%`;
/** Keeps the sign on the left of the number inside right-to-left text. */
const inText = (percent: number) => '\u200e' + signed(percent) + '\u200e';

/**
 * The bottom line as text, composed locally. It goes into the transcript so
 * the answer still reads whole when copied or continued.
 */
export function describeSettingsSuggestion(
  value: SettingsSuggestion,
  locale: 'en' | 'he',
): string {
  const he = locale === 'he';
  const move = (title: string, block: SuggestedBlock, unit: string) =>
    he
      ? `- **${title} ${block.from}–${block.until}:** מ־${block.current} ל־${block.suggested} ${unit} (${inText(
          changePercent(block),
        )})`
      : `- **${title} ${block.from}–${block.until}:** ${block.current} → ${block.suggested} ${unit} (${inText(
          changePercent(block),
        )})`;
  const section = (
    title: string,
    list: readonly SuggestedBlock[],
    unit: string,
    none: string,
  ) => {
    const moves = list.filter(changed);
    if (!moves.length) {
      return [`- **${title}:** ${none}`];
    }
    const top = [...moves]
      .sort(
        (a, b) => Math.abs(changePercent(b)) - Math.abs(changePercent(a)),
      )
      .slice(0, 4)
      .sort((a, b) => a.from.localeCompare(b.from));
    const rest = moves.length - top.length;
    return [
      ...top.map(block => move(title, block, unit)),
      ...(rest > 0
        ? [
            he
              ? `- ${title}: עוד ${rest} חלונות בטבלה למטה`
              : `- ${title}: ${rest} more windows in the table below`,
          ]
        : []),
    ];
  };
  const none = he ? 'אין שינוי מוצע' : 'no change suggested';
  const lines = [
    he
      ? `**השורה התחתונה לפי ${value.daysUsed} ימים (${value.startDate} עד ${value.endDate}):**`
      : `**Bottom line from ${value.daysUsed} days (${value.startDate} to ${value.endDate}):**`,
    ...section(he ? 'בזאל' : 'Basal', value.basal, he ? 'יח׳/שעה' : 'U/h', none),
    ...section(
      he ? 'רגישות (ISF)' : 'Sensitivity (ISF)',
      value.isf,
      value.isfUnit,
      value.isfSamples < 10
        ? he
          ? 'אין מספיק ירידות נקיות אחרי תיקון כדי לחשב'
          : 'too few clean correction falls to compute'
        : none,
    ),
    ...section(
      he ? 'יחס פחמימות' : 'Carb ratio',
      value.carbRatio,
      he ? 'גרם/יח׳' : 'g/U',
      value.meals
        ? none
        : he
        ? 'אין ארוחות רשומות שאפשר לחשב מהן'
        : 'no logged meals to compute from',
    ),
    he
      ? `סך בזאל יומי: ${value.dailyBasal.current} ← ${value.dailyBasal.suggested} יח׳.`
      : `Daily basal total: ${value.dailyBasal.current} → ${value.dailyBasal.suggested} U.`,
    he
      ? 'חישוב אוטומטי בסגנון Autotune מנתוני עבר. לא נבדק קלינית, והאפליקציה לא משנה כלום ב־Loop.'
      : 'Automatic Autotune-style estimate from past data. Not clinically validated, and the app changes nothing in Loop.',
  ];
  return lines.join('\n');
}
