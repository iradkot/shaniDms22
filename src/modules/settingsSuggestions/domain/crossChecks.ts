/**
 * Second opinion on an Autotune-style suggestion, from two methods that do
 * not look at glucose at all:
 *
 * 1. What the closed loop actually delivered against the scheduled basal, by
 *    hour of day. A loop that adds insulin at the same hours on most days is
 *    itself evidence about those hours.
 * 2. Rules of thumb that derive settings from the total daily dose (TDD).
 *
 * Sources for the constants (mg/dL, grams, U/day):
 * - Correction factor: 1500/TDD (King 2010) up to about 2000/TDD (Walsh 2010,
 *   1960 in the paper's table); 1700/TDD is the AACE/ACE 2014 and Davidson
 *   figure.
 * - Carb ratio: 300/TDD (King 2010) up to 500/TDD; 450/TDD is Walsh 2010 and
 *   AACE/ACE 2014.
 * - Basal share of TDD: 30-40% in prospective studies (King, Kuroda), 47-50%
 *   in retrospective pump data and guidelines (Davidson, Walsh, AACE/ACE).
 *   Review: Kuroda et al. 2016, PMC4960276.
 *
 * The rules were fitted on adults eating a mixed diet on open-loop pumps.
 * They are ranges, not targets, so a rule can only say "inside" or "outside".
 * They are not used for a verdict when logged carbs are low (basal share and
 * carb ratio shift by design) or when TDD is small (children: Alemzadeh 2012
 * found 2800/TDD).
 *
 * Pure and deterministic: no clock, no time zone, no I/O.
 */

export type CrossCheckVerdict = 'agrees' | 'neutral' | 'disagrees';
export type CrossCheckLocale = 'en' | 'he';

export interface CrossCheckSlot {
  /** Minutes after local midnight. The first slot starts at 0. */
  readonly minutes: number;
  readonly current: number;
  readonly suggested: number;
}

export interface CrossCheckBasalHour {
  readonly hour: number;
  readonly current: number;
  readonly suggested: number;
}

export interface DailyInsulin {
  /** Every bolus, automatic ones included. */
  readonly bolusUnits: number;
  /** The part of `bolusUnits` the loop gave on its own. */
  readonly automaticBolusUnits: number;
  /** Basal actually delivered; unrecorded time counts as scheduled. */
  readonly basalUnits: number;
  readonly scheduledBasalUnits: number;
  /** Null when no carbs were logged that day. */
  readonly carbsGrams: number | null;
}

export interface DeliveredVsScheduledHour {
  readonly hour: number;
  /**
   * Basal delivered plus automatic boluses, over scheduled basal, all days
   * together. Null when nothing is scheduled in this hour.
   */
  readonly ratio: number | null;
  /** Days on which this hour got at least 10% more than scheduled. */
  readonly daysAbove: number;
  /** Days on which this hour got at least 10% less than scheduled. */
  readonly daysBelow: number;
  readonly days: number;
  /** Mean per day, U. */
  readonly deliveredUnits: number;
  readonly scheduledUnits: number;
}

export interface DeliveryRun {
  readonly direction: 'above' | 'below';
  readonly startHour: number;
  /** Exclusive, 1 to 24. A run may wrap past midnight: start 22, end 4. */
  readonly endHour: number;
  readonly hours: number;
  /** Delivered over scheduled for the whole run. */
  readonly ratio: number;
  /** Days on which the run as a whole was at least 10% off, same direction. */
  readonly daysAgreeing: number;
  readonly days: number;
}

export interface DeliverySummary {
  readonly days: readonly DailyInsulin[];
  /** Always 24 entries, hour 0 to 23. */
  readonly deliveredVsScheduled: readonly DeliveredVsScheduledHour[];
  /** The stretch of hours where the loop moved the most insulin, if any. */
  readonly strongestRun: DeliveryRun | null;
}

export interface DeliveryInput {
  readonly days: readonly {readonly startMs: number; readonly endMs: number}[];
  readonly boluses: readonly {
    readonly timestampMs: number;
    readonly units: number;
    /** True for a bolus the loop gave on its own (Loop automatic bolus). */
    readonly automatic?: boolean;
  }[];
  readonly basalDeliveries: readonly {
    readonly startMs: number;
    readonly endMs: number;
    readonly units: number;
  }[];
  /** U/h for local hours 0 to 23. */
  readonly scheduledHourlyBasal: readonly number[];
  readonly carbs?: readonly {
    readonly timestampMs: number;
    readonly grams: number;
  }[];
  readonly minuteOfDay: (timestampMs: number) => number;
}

export type CrossCheckNote =
  /** Fewer than three days: no verdicts. */
  | 'fewDays'
  /** TDD varies by more than 25% day to day. */
  | 'unsteadyTdd'
  /** Under 100 g logged a day: share and carb-ratio rules do not apply. */
  | 'lowCarb'
  /** Under 20 U a day: the adult constants do not apply. */
  | 'lowTdd'
  /** No carbs logged at all. */
  | 'noCarbs'
  /** A fifth or more of the insulin came as automatic boluses. */
  | 'automaticBoluses';

export interface RuleRangeCheck {
  readonly verdict: CrossCheckVerdict;
  /** False when the rule was not used for the verdict; see `notes`. */
  readonly applicable: boolean;
  /** Time-weighted over the day. */
  readonly current: number;
  readonly suggested: number;
  readonly changePercent: number;
  readonly ruleLow: number;
  readonly ruleHigh: number;
  /** 1700/TDD or 450/TDD. */
  readonly ruleTypical: number;
  readonly position: 'below' | 'inside' | 'above';
}

export interface BasalCrossCheck {
  readonly verdict: CrossCheckVerdict;
  /** Hours where suggestion and loop both moved the same way. */
  readonly hoursSame: number;
  /** Hours where they moved in opposite ways. */
  readonly hoursOpposite: number;
  /** Hours where only the suggestion moved. */
  readonly hoursSuggestionOnly: number;
  /** Hours where only the loop moved. */
  readonly hoursLoopOnly: number;
  /** U/day. */
  readonly scheduledDaily: number;
  readonly suggestedDaily: number;
  readonly deliveredDaily: number;
  /** Delivered basal plus automatic boluses, over scheduled. */
  readonly deliveredRatio: number;
  /** Shares of average TDD, 0 to 1. */
  readonly scheduledShare: number;
  readonly deliveredShare: number;
  readonly suggestedShare: number;
  readonly shareRuleLow: number;
  readonly shareRuleHigh: number;
  readonly shareApplicable: boolean;
}

export interface CrossCheckResult {
  readonly days: number;
  readonly tdd: {
    readonly mean: number;
    readonly sd: number;
    /** sd / mean. */
    readonly variation: number;
    readonly min: number;
    readonly max: number;
  };
  readonly automaticBolusShare: number;
  /** Mean over days that logged carbs; null when none did. */
  readonly dailyCarbs: number | null;
  /**
   * Scheduled basal plus logged carbs over carb ratio, U/day: what the
   * settings alone account for. Unlogged carbs make it too small.
   */
  readonly impliedTdd: {
    readonly current: number;
    readonly suggested: number;
  } | null;
  readonly deliveredVsScheduled: readonly DeliveredVsScheduledHour[];
  readonly strongestRun: DeliveryRun | null;
  readonly basal: BasalCrossCheck;
  readonly isf: RuleRangeCheck;
  readonly carbRatio: RuleRangeCheck;
  readonly notes: readonly CrossCheckNote[];
}

export interface CrossCheckInput {
  readonly delivery: DeliverySummary;
  readonly basal: readonly CrossCheckBasalHour[];
  /** mg/dL per U */
  readonly isf: readonly CrossCheckSlot[];
  /** g per U */
  readonly carbRatio: readonly CrossCheckSlot[];
}

const STEP_MS = 300_000;
const HOUR_MS = 3_600_000;
/** A day or hour counts as moved when it is this far from scheduled. */
const DELIVERY_BAND = 0.1;
/** Share of days that must point the same way for an hour to count. */
const DAY_MAJORITY = 0.6;
/** A suggested hourly basal change smaller than this is "no change". */
const BASAL_CHANGE = 0.05;
/** Same, for the day-weighted ISF and carb ratio. */
const RATIO_CHANGE = 0.03;
const MIN_DAYS = 3;

export const ISF_RULE = {low: 1500, typical: 1700, high: 2000} as const;
export const CARB_RATIO_RULE = {low: 300, typical: 450, high: 500} as const;
export const BASAL_SHARE_RULE = {low: 0.3, high: 0.5} as const;
export const LOW_CARB_GRAMS = 100;
export const LOW_TDD_UNITS = 20;
const UNSTEADY_TDD = 0.25;
const AUTOMATIC_SHARE = 0.2;

const round = (value: number, digits: number) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);
const mean = (values: readonly number[]) =>
  values.length > 0 ? sum(values) / values.length : 0;
const zeros = (length: number) => new Array<number>(length).fill(0);

const moved = (ratio: number): -1 | 0 | 1 =>
  ratio >= 1 + DELIVERY_BAND ? 1 : ratio <= 1 - DELIVERY_BAND ? -1 : 0;

/**
 * Daily insulin totals and the hour-by-hour ratio of what the loop delivered
 * to what was scheduled. Days are the caller's local days; a day does not
 * have to start at midnight.
 */
export function summarizeDelivery(input: DeliveryInput): DeliverySummary {
  const rate = (hour: number) => {
    const value = input.scheduledHourlyBasal[hour];
    return value !== undefined && Number.isFinite(value) && value > 0
      ? value
      : 0;
  };
  const days = input.days.filter(day => day.endMs - day.startMs >= STEP_MS);
  const dayOf = (timestampMs: number) =>
    days.findIndex(day => timestampMs >= day.startMs && timestampMs < day.endMs);

  // [day][hour]
  const delivered = days.map(() => zeros(24));
  const scheduled = days.map(() => zeros(24));
  const present = days.map(() => new Array<boolean>(24).fill(false));
  const basalUnits = zeros(days.length);
  const bolusUnits = zeros(days.length);
  const automaticUnits = zeros(days.length);
  const carbs: (number | null)[] = days.map(() => null);

  const hourOf = (timestampMs: number) =>
    Math.min(23, Math.max(0, Math.floor(input.minuteOfDay(timestampMs) / 60)));

  days.forEach((day, dayIndex) => {
    const steps = Math.ceil((day.endMs - day.startMs) / STEP_MS);
    const recorded = zeros(steps);
    const covered = zeros(steps);
    for (const delivery of input.basalDeliveries) {
      const duration = delivery.endMs - delivery.startMs;
      if (
        !(duration > 0) ||
        !(delivery.units >= 0) ||
        delivery.endMs <= day.startMs ||
        delivery.startMs >= day.endMs
      ) {
        continue;
      }
      const first = Math.max(
        0,
        Math.floor((delivery.startMs - day.startMs) / STEP_MS),
      );
      const last = Math.min(
        steps - 1,
        Math.floor((delivery.endMs - 1 - day.startMs) / STEP_MS),
      );
      for (let step = first; step <= last; step++) {
        const from = day.startMs + step * STEP_MS;
        const to = Math.min(day.endMs, from + STEP_MS);
        const overlap =
          Math.min(delivery.endMs, to) - Math.max(delivery.startMs, from);
        if (overlap > 0) {
          recorded[step]! += (delivery.units * overlap) / duration;
          covered[step]! += overlap;
        }
      }
    }
    for (let step = 0; step < steps; step++) {
      const from = day.startMs + step * STEP_MS;
      const length = Math.min(day.endMs, from + STEP_MS) - from;
      const hour = hourOf(from);
      const plan = (rate(hour) * length) / HOUR_MS;
      const gap = Math.max(0, 1 - covered[step]! / length);
      const got = recorded[step]! + plan * gap;
      delivered[dayIndex]![hour]! += got;
      scheduled[dayIndex]![hour]! += plan;
      present[dayIndex]![hour] = true;
      basalUnits[dayIndex]! += got;
    }
  });

  for (const bolus of input.boluses) {
    const dayIndex = dayOf(bolus.timestampMs);
    if (dayIndex < 0 || !(bolus.units > 0)) {
      continue;
    }
    bolusUnits[dayIndex]! += bolus.units;
    if (bolus.automatic === true) {
      // Insulin the loop added on top of the schedule, whatever the channel.
      automaticUnits[dayIndex]! += bolus.units;
      delivered[dayIndex]![hourOf(bolus.timestampMs)]! += bolus.units;
    }
  }
  for (const entry of input.carbs ?? []) {
    const dayIndex = dayOf(entry.timestampMs);
    if (dayIndex >= 0 && entry.grams > 0) {
      carbs[dayIndex] = (carbs[dayIndex] ?? 0) + entry.grams;
    }
  }

  const hours: DeliveredVsScheduledHour[] = [];
  for (let hour = 0; hour < 24; hour++) {
    let got = 0;
    let plan = 0;
    let count = 0;
    let above = 0;
    let below = 0;
    days.forEach((_, dayIndex) => {
      if (!present[dayIndex]![hour]) {
        return;
      }
      const dayGot = delivered[dayIndex]![hour]!;
      const dayPlan = scheduled[dayIndex]![hour]!;
      count++;
      got += dayGot;
      plan += dayPlan;
      const direction =
        dayPlan > 0 ? moved(dayGot / dayPlan) : dayGot > 0 ? 1 : 0;
      above += direction === 1 ? 1 : 0;
      below += direction === -1 ? 1 : 0;
    });
    hours.push({
      hour,
      ratio: plan > 0 ? round(got / plan, 3) : null,
      daysAbove: above,
      daysBelow: below,
      days: count,
      deliveredUnits: count > 0 ? round(got / count, 3) : 0,
      scheduledUnits: count > 0 ? round(plan / count, 3) : 0,
    });
  }

  return {
    days: days.map((_, dayIndex) => ({
      bolusUnits: round(bolusUnits[dayIndex]!, 3),
      automaticBolusUnits: round(automaticUnits[dayIndex]!, 3),
      basalUnits: round(basalUnits[dayIndex]!, 3),
      scheduledBasalUnits: round(sum(scheduled[dayIndex]!), 3),
      carbsGrams: carbs[dayIndex] ?? null,
    })),
    deliveredVsScheduled: hours,
    strongestRun: strongestRun(hours, delivered, scheduled),
  };
}

/** Which way the loop moved an hour, counting only a majority of days. */
export function loopDirection(hour: DeliveredVsScheduledHour): -1 | 0 | 1 {
  if (hour.ratio === null || hour.days === 0) {
    return 0;
  }
  const direction = moved(hour.ratio);
  const agreeing = direction === 1 ? hour.daysAbove : hour.daysBelow;
  return direction !== 0 && agreeing >= DAY_MAJORITY * hour.days
    ? direction
    : 0;
}

function strongestRun(
  hours: readonly DeliveredVsScheduledHour[],
  delivered: readonly (readonly number[])[],
  scheduled: readonly (readonly number[])[],
): DeliveryRun | null {
  const directions = hours.map(loopDirection);
  if (directions.every(direction => direction === 0)) {
    return null;
  }
  // Start after a break so a run that wraps midnight is walked in one piece.
  let origin = directions.findIndex(
    (direction, hour) => direction !== directions[(hour + 23) % 24],
  );
  origin = origin < 0 ? 0 : origin;
  let best: DeliveryRun | null = null;
  let bestUnits = 0;
  let offset = 0;
  while (offset < 24) {
    const startHour = (origin + offset) % 24;
    const direction = directions[startHour]!;
    let length = 1;
    while (
      offset + length < 24 &&
      directions[(origin + offset + length) % 24] === direction
    ) {
      length++;
    }
    if (direction !== 0) {
      const runHours = Array.from(
        {length},
        (_, index) => (startHour + index) % 24,
      );
      let got = 0;
      let plan = 0;
      let agreeing = 0;
      let days = 0;
      delivered.forEach((dayDelivered, dayIndex) => {
        const dayGot = sum(runHours.map(hour => dayDelivered[hour]!));
        const dayPlan = sum(runHours.map(hour => scheduled[dayIndex]![hour]!));
        if (!(dayPlan > 0)) {
          return;
        }
        days++;
        got += dayGot;
        plan += dayPlan;
        agreeing += moved(dayGot / dayPlan) === direction ? 1 : 0;
      });
      const units = days > 0 ? Math.abs(got - plan) / days : 0;
      if (plan > 0 && units > bestUnits) {
        bestUnits = units;
        best = {
          direction: direction === 1 ? 'above' : 'below',
          startHour,
          endHour: ((startHour + length - 1) % 24) + 1,
          hours: length,
          ratio: round(got / plan, 3),
          daysAgreeing: agreeing,
          days,
        };
      }
    }
    offset += length;
  }
  return best;
}

const dayWeighted = (
  slots: readonly CrossCheckSlot[],
  pick: (slot: CrossCheckSlot) => number,
) => {
  const ordered = [...slots].sort((a, b) => a.minutes - b.minutes);
  let total = 0;
  ordered.forEach((slot, index) => {
    const from = index === 0 ? 0 : slot.minutes;
    const to = ordered[index + 1]?.minutes ?? 1440;
    total += pick(slot) * Math.max(0, to - from);
  });
  return total / 1440;
};

function rangeCheck(
  slots: readonly CrossCheckSlot[],
  tdd: number,
  rule: {readonly low: number; readonly typical: number; readonly high: number},
  applicable: boolean,
): RuleRangeCheck {
  const current = dayWeighted(slots, slot => slot.current);
  const suggested = dayWeighted(slots, slot => slot.suggested);
  const low = rule.low / tdd;
  const high = rule.high / tdd;
  const side = (value: number) => (value < low ? -1 : value > high ? 1 : 0);
  const change = current > 0 ? suggested / current - 1 : 0;
  const direction = Math.abs(change) < RATIO_CHANGE ? 0 : Math.sign(change);
  const before = side(current);
  const after = side(suggested);

  let verdict: CrossCheckVerdict = 'neutral';
  if (applicable && current > 0 && suggested > 0) {
    if (direction === 0) {
      // Outside the range with no change suggested: the rule is too crude
      // to call that a disagreement.
      verdict = before === 0 ? 'agrees' : 'neutral';
    } else if (before !== 0) {
      verdict = direction === -before ? 'agrees' : 'disagrees';
    } else {
      // A move inside the range is something the rule cannot judge.
      verdict = after === 0 ? 'neutral' : 'disagrees';
    }
  }
  return {
    verdict,
    applicable,
    current: round(current, 1),
    suggested: round(suggested, 1),
    changePercent: Math.round(change * 100),
    ruleLow: round(low, 1),
    ruleHigh: round(high, 1),
    ruleTypical: round(rule.typical / tdd, 1),
    position: after < 0 ? 'below' : after > 0 ? 'above' : 'inside',
  };
}

/** Null without a single day of insulin to work from. */
export function crossCheckSettings(
  input: CrossCheckInput,
): CrossCheckResult | null {
  const days = input.delivery.days;
  const totals = days.map(day => day.bolusUnits + day.basalUnits);
  const tdd = mean(totals);
  if (days.length === 0 || !(tdd > 0) || input.basal.length !== 24) {
    return null;
  }
  const sd = Math.sqrt(mean(totals.map(total => (total - tdd) ** 2)));
  const variation = sd / tdd;
  const carbDays = days
    .map(day => day.carbsGrams)
    .filter((grams): grams is number => grams !== null);
  const dailyCarbs = carbDays.length > 0 ? mean(carbDays) : null;
  const automaticShare = mean(days.map(day => day.automaticBolusUnits)) / tdd;

  const notes: CrossCheckNote[] = [];
  const enoughDays = days.length >= MIN_DAYS;
  if (!enoughDays) {
    notes.push('fewDays');
  }
  if (variation > UNSTEADY_TDD) {
    notes.push('unsteadyTdd');
  }
  if (dailyCarbs === null) {
    notes.push('noCarbs');
  } else if (dailyCarbs < LOW_CARB_GRAMS) {
    notes.push('lowCarb');
  }
  const lowTdd = tdd < LOW_TDD_UNITS;
  if (lowTdd) {
    notes.push('lowTdd');
  }
  if (automaticShare >= AUTOMATIC_SHARE) {
    notes.push('automaticBoluses');
  }
  const mixedDiet = dailyCarbs !== null && dailyCarbs >= LOW_CARB_GRAMS;
  const rulesApply = enoughDays && !lowTdd;

  const byHour = new Map(
    input.delivery.deliveredVsScheduled.map(hour => [hour.hour, hour]),
  );
  let same = 0;
  let opposite = 0;
  let suggestionOnly = 0;
  let loopOnly = 0;
  for (const hour of input.basal) {
    const change = hour.current > 0 ? hour.suggested / hour.current - 1 : 0;
    const wanted = Math.abs(change) < BASAL_CHANGE ? 0 : Math.sign(change);
    const observed = byHour.get(hour.hour);
    const loop = observed ? loopDirection(observed) : 0;
    if (wanted === 0 && loop === 0) {
      continue;
    }
    if (wanted === loop) {
      same++;
    } else if (wanted === 0) {
      loopOnly++;
    } else if (loop === 0) {
      suggestionOnly++;
    } else {
      opposite++;
    }
  }
  const informative = same + opposite + suggestionOnly + loopOnly;

  const scheduledDaily = sum(input.basal.map(hour => hour.current));
  const suggestedDaily = sum(input.basal.map(hour => hour.suggested));
  const deliveredDaily = mean(days.map(day => day.basalUnits));
  const plannedDaily = mean(days.map(day => day.scheduledBasalUnits));
  const automaticDaily = mean(days.map(day => day.automaticBolusUnits));
  const scheduledShare = scheduledDaily / tdd;
  const suggestedShare = suggestedDaily / tdd;
  const shareApplicable = rulesApply && mixedDiet;
  const shareSide = (share: number) =>
    share < BASAL_SHARE_RULE.low ? -1 : share > BASAL_SHARE_RULE.high ? 1 : 0;

  let basalVerdict: CrossCheckVerdict = 'neutral';
  if (enoughDays) {
    if (informative === 0) {
      // Nothing suggested and the loop ran the schedule as written.
      basalVerdict = 'agrees';
    } else if (same >= 0.6 * informative && opposite * 4 <= same) {
      basalVerdict = 'agrees';
    } else if (
      opposite >= 0.4 * informative ||
      (opposite > same && opposite >= 3)
    ) {
      basalVerdict = 'disagrees';
    } else if (shareApplicable && same === 0 && opposite === 0) {
      // The loop is silent, so the share of TDD is the only other witness.
      const before = shareSide(scheduledShare);
      const after = shareSide(suggestedShare);
      const direction = Math.sign(suggestedDaily - scheduledDaily);
      if (before === 0) {
        basalVerdict = after === 0 ? 'neutral' : 'disagrees';
      } else if (direction !== 0) {
        basalVerdict = direction === -before ? 'agrees' : 'disagrees';
      }
    }
  }

  const carbRuleApplies = rulesApply && mixedDiet;
  const currentRatio = dayWeighted(input.carbRatio, slot => slot.current);
  const suggestedRatio = dayWeighted(input.carbRatio, slot => slot.suggested);

  return {
    days: days.length,
    tdd: {
      mean: round(tdd, 1),
      sd: round(sd, 1),
      variation: round(variation, 3),
      min: round(Math.min(...totals), 1),
      max: round(Math.max(...totals), 1),
    },
    automaticBolusShare: round(automaticShare, 3),
    dailyCarbs: dailyCarbs === null ? null : Math.round(dailyCarbs),
    impliedTdd:
      dailyCarbs !== null && currentRatio > 0 && suggestedRatio > 0
        ? {
            current: round(scheduledDaily + dailyCarbs / currentRatio, 1),
            suggested: round(suggestedDaily + dailyCarbs / suggestedRatio, 1),
          }
        : null,
    deliveredVsScheduled: input.delivery.deliveredVsScheduled,
    strongestRun: input.delivery.strongestRun,
    basal: {
      verdict: basalVerdict,
      hoursSame: same,
      hoursOpposite: opposite,
      hoursSuggestionOnly: suggestionOnly,
      hoursLoopOnly: loopOnly,
      scheduledDaily: round(scheduledDaily, 2),
      suggestedDaily: round(suggestedDaily, 2),
      deliveredDaily: round(deliveredDaily, 2),
      deliveredRatio:
        plannedDaily > 0
          ? round((deliveredDaily + automaticDaily) / plannedDaily, 3)
          : 1,
      scheduledShare: round(scheduledShare, 3),
      deliveredShare: round(deliveredDaily / tdd, 3),
      suggestedShare: round(suggestedShare, 3),
      shareRuleLow: BASAL_SHARE_RULE.low,
      shareRuleHigh: BASAL_SHARE_RULE.high,
      shareApplicable,
    },
    isf: rangeCheck(input.isf, tdd, ISF_RULE, rulesApply),
    carbRatio: rangeCheck(
      input.carbRatio,
      tdd,
      CARB_RATIO_RULE,
      carbRuleApplies,
    ),
    notes,
  };
}

const clock = (hour: number) => `${String(hour % 24).padStart(2, '0')}:00`;
const trim = (value: number) => String(round(value, value < 20 ? 1 : 0));

const COPY = {
  en: {
    run: (run: DeliveryRun, percent: number) =>
      `Loop delivered ${percent}% ${
        run.direction === 'above' ? 'more' : 'less'
      } basal than scheduled between ${clock(run.startHour)} and ${clock(
        run.endHour,
      )} on ${run.daysAgreeing} of ${run.days} days.`,
    steady: (days: number) =>
      `Loop delivered within 10% of the scheduled basal at every hour over ${days} days.`,
    same: (up: boolean) =>
      `That points the same way as the suggested ${
        up ? 'increase' : 'decrease'
      }.`,
    opposite: (up: boolean) =>
      `The suggestion for those hours goes the other way, ${
        up ? 'an increase' : 'a decrease'
      }.`,
    none: 'No basal change is suggested for those hours.',
    rule: (
      name: 'isf' | 'carbRatio',
      tdd: number,
      check: RuleRangeCheck,
    ) =>
      `At an average of ${trim(tdd)} U a day, common rules of thumb put ${
        name === 'isf' ? 'ISF' : 'carb ratio'
      } between ${trim(check.ruleLow)} and ${trim(check.ruleHigh)} ${
        name === 'isf' ? 'mg/dL per U' : 'g per U'
      }; the suggested ${trim(check.suggested)} is ${
        {below: 'below', inside: 'inside', above: 'above'}[check.position]
      } that range.`,
    tdd: (tdd: number, sd: number, days: number) =>
      `Total daily insulin averaged ${trim(tdd)} U (±${trim(
        sd,
      )}) over ${days} days.`,
  },
  he: {
    run: (run: DeliveryRun, percent: number) =>
      `Loop נתן ${percent}% ${
        run.direction === 'above' ? 'יותר' : 'פחות'
      } בזאל מהמתוכנן בין ${clock(run.startHour)} ל-${clock(run.endHour)} ב-${
        run.daysAgreeing
      } מתוך ${run.days} ימים.`,
    steady: (days: number) =>
      `Loop נתן בכל שעה בזאל בטווח של 10% מהמתוכנן לאורך ${days} ימים.`,
    same: (up: boolean) =>
      `זה באותו כיוון כמו ${up ? 'ההעלאה' : 'ההורדה'} המוצעת.`,
    opposite: (up: boolean) =>
      `ההצעה לשעות האלה הולכת בכיוון ההפוך, ${up ? 'העלאה' : 'הורדה'}.`,
    none: 'לא הוצע שינוי בבזאל בשעות האלה.',
    rule: (
      name: 'isf' | 'carbRatio',
      tdd: number,
      check: RuleRangeCheck,
    ) =>
      `בממוצע של ${trim(tdd)} יח׳ ביום, כללי האצבע המקובלים נותנים ${
        name === 'isf' ? 'רגישות (ISF)' : 'יחס פחמימות'
      } בין ${trim(check.ruleLow)} ל-${trim(check.ruleHigh)} ${
        name === 'isf' ? 'מ״ג/ד״ל ליח׳' : 'גרם ליח׳'
      }; הערך המוצע, ${trim(check.suggested)}, ${
        {below: 'מתחת לטווח', inside: 'בתוך הטווח', above: 'מעל הטווח'}[
          check.position
        ]
      }.`,
    tdd: (tdd: number, sd: number, days: number) =>
      `סך האינסולין היומי היה בממוצע ${trim(tdd)} יח׳ (±${trim(
        sd,
      )}) לאורך ${days} ימים.`,
  },
} as const;

/**
 * At most three short sentences of fact: what the loop did, how that sits
 * with the suggestion, and where the suggestion falls against the TDD rules.
 */
export function describeCrossChecks(
  result: CrossCheckResult,
  locale: CrossCheckLocale,
  basal?: readonly CrossCheckBasalHour[],
): string[] {
  const copy = COPY[locale];
  const sentences: string[] = [];
  const run = result.strongestRun;
  if (run) {
    sentences.push(copy.run(run, Math.round(Math.abs(run.ratio - 1) * 100)));
    if (basal) {
      let current = 0;
      let suggested = 0;
      for (const hour of basal) {
        const offset = (hour.hour - run.startHour + 24) % 24;
        if (offset < run.hours) {
          current += hour.current;
          suggested += hour.suggested;
        }
      }
      const change = current > 0 ? suggested / current - 1 : 0;
      if (Math.abs(change) < RATIO_CHANGE) {
        sentences.push(copy.none);
      } else if (change > 0 === (run.direction === 'above')) {
        sentences.push(copy.same(change > 0));
      } else {
        sentences.push(copy.opposite(change > 0));
      }
    }
  } else if (result.days >= MIN_DAYS) {
    sentences.push(copy.steady(result.days));
  }
  // A setting the suggestion changes goes first, then a rule with something
  // to say; ISF wins a tie.
  const weight = (check: RuleRangeCheck) =>
    2 * Number(Math.abs(check.changePercent) >= RATIO_CHANGE * 100) +
    Number(check.verdict !== 'neutral');
  const rule = (
    [
      ['isf', result.isf],
      ['carbRatio', result.carbRatio],
    ] as const
  )
    .filter(([, check]) => check.applicable)
    .sort(([, a], [, b]) => weight(b) - weight(a))[0];
  sentences.push(
    rule
      ? copy.rule(rule[0], result.tdd.mean, rule[1])
      : copy.tdd(result.tdd.mean, result.tdd.sd, result.days),
  );
  return sentences.slice(0, 3);
}
