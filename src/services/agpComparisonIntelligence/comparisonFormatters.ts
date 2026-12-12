import type {AgpSettingsValueDiff} from './types';

export function formatSigned(value: number) {
  const rounded = Math.abs(value) >= 10 ? value.toFixed(0) : value.toFixed(1);
  return `${value > 0 ? '+' : ''}${rounded}`;
}

export function formatPercentChangeHe(
  previous: number | null,
  current: number | null,
  delta: number,
  detail: 'full' | 'compact' = 'full',
) {
  if (previous == null || current == null) {
    return `השתנה ב־${formatSigned(delta)} נקודות אחוז`;
  }
  const change = `${delta >= 0 ? 'עלה' : 'ירד'} מ־${previous.toFixed(
    0,
  )}% ל־${current.toFixed(0)}%`;
  return detail === 'compact'
    ? change
    : `${change} (${Math.abs(delta).toFixed(0)} נקודות אחוז)`;
}

export function formatNumberChangeHe(
  previous: number | null,
  current: number | null,
  delta: number,
  unit: string,
  gender: 'masculine' | 'feminine' = 'masculine',
) {
  const feminine = gender === 'feminine';
  if (previous == null || current == null) {
    return `${feminine ? 'השתנתה' : 'השתנה'} ב־${formatSigned(delta)} ${unit}`;
  }
  const up = feminine ? 'עלתה' : 'עלה';
  const down = feminine ? 'ירדה' : 'ירד';
  return `${delta >= 0 ? up : down} מ־${previous.toFixed(
    0,
  )} ל־${current.toFixed(0)} ${unit}`;
}

function formatSettingValue(value: number | null) {
  return value == null ? '-' : Number(value.toFixed(2)).toString();
}

export function formatSettingDiffHe(diff: AgpSettingsValueDiff) {
  return `${diff.labelHe}: מ־${formatSettingValue(
    diff.previous,
  )} ל־${formatSettingValue(diff.current)}`;
}

export function formatSettingDiffEn(diff: AgpSettingsValueDiff) {
  return `${diff.labelEn}: ${formatSettingValue(
    diff.previous,
  )} -> ${formatSettingValue(diff.current)}`;
}
