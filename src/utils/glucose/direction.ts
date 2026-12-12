import type {AlertRuleTrend} from '../../modules/alerts';
import type {PreMealTrend} from '../../modules/preMealAssistance';
import type {TrendDirectionString} from '../../types/notifications';

// The three consumers use different vocabularies. In particular a flat
// observation is not a directional alert and "any" is only a rule setting.
const directions = [
  {
    name: 'DoubleDown',
    symbol: '↓↓',
    alert: 'double-down',
    preMeal: 'double-down',
    rotation: 180,
  },
  {
    name: 'SingleDown',
    symbol: '↓',
    alert: 'single-down',
    preMeal: 'down',
    rotation: 180,
  },
  {
    name: 'FortyFiveDown',
    symbol: '↘',
    alert: 'forty-five-down',
    preMeal: 'forty-five-down',
    rotation: 135,
  },
  {name: 'Flat', symbol: '→', alert: undefined, preMeal: 'flat', rotation: 90},
  {
    name: 'FortyFiveUp',
    symbol: '↗',
    alert: 'forty-five-up',
    preMeal: 'forty-five-up',
    rotation: 45,
  },
  {
    name: 'SingleUp',
    symbol: '↑',
    alert: 'single-up',
    preMeal: 'up',
    rotation: 0,
  },
  {
    name: 'DoubleUp',
    symbol: '↑↑',
    alert: 'double-up',
    preMeal: 'double-up',
    rotation: 0,
  },
] as const satisfies readonly {
  name: TrendDirectionString;
  symbol: string;
  alert: Exclude<AlertRuleTrend, 'any'> | undefined;
  preMeal: PreMealTrend;
  rotation: number;
}[];

export const glucoseDirections = directions.map(item => item.name);

export const glucoseDirection = (name: unknown) =>
  directions.find(item => item.name === name);

export const unavailableDirection = (
  name: unknown,
): name is 'NOT COMPUTABLE' | 'RATE OUT OF RANGE' =>
  name === 'NOT COMPUTABLE' || name === 'RATE OUT OF RANGE';

export const legacyRuleTrend = (name: unknown): AlertRuleTrend | undefined =>
  name === 'Flat' || unavailableDirection(name)
    ? 'any'
    : glucoseDirection(name)?.alert;

export const legacyRuleDirection = (
  trend: AlertRuleTrend,
): TrendDirectionString => {
  if (trend === 'any') {
    return 'Flat';
  }
  const entry = directions.find(item => item.alert === trend);
  if (!entry) {
    throw new Error('Unsupported alert trend.');
  }
  return entry.name;
};
