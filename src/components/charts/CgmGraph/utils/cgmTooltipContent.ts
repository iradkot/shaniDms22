import {formatDateToLocaleTimeString} from 'app/utils/datetime.utils';

// Reading time and event time are separate anchors. A nearby bolus must
// never change the time displayed for the glucose reading.
export function cgmTooltipContent(
  bg: {sgv: number; date: number} | null,
  boluses: readonly {amount: number; timestamp: string}[],
  carbs: readonly {carbs: number; timestamp: number}[],
) {
  const bgOnly = !!bg && boluses.length === 0;
  const single = !!bg && boluses.length === 1;
  const tooltipWidth = !bg ? 210 : bgOnly ? 160 : single ? 240 : 250;

  const result: string[] = [];
  if (bg) {
    result.push(`BG: ${bg.sgv} mg/dL`);
  }
  if (boluses.length) {
    if (!single) {
      result.push(`Boluses (${boluses.length})`);
    }
    for (const {amount, timestamp} of boluses) {
      result.push(
        `${single ? 'Bolus: ' : ''}${amount.toFixed(
          1,
        )}u @ ${formatDateToLocaleTimeString(timestamp)}`,
      );
    }
    const meals = single
      ? carbs.slice(0, 1)
      : carbs.filter(item => item.carbs > 0);
    if (!single && meals.length) {
      result.push(`Carbs (${meals.length})`);
    }
    for (const item of meals) {
      result.push(
        `${single ? 'Carbs: ' : ''}${Math.round(
          item.carbs,
        )}g @ ${formatDateToLocaleTimeString(item.timestamp)}`,
      );
    }
  }
  if (bg) {
    result.push(`Time: ${formatDateToLocaleTimeString(bg.date)}`);
  }
  return {rows: result, tooltipWidth, bgOnly, single};
}
