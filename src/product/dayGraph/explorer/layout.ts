import {historyWidth} from './outlook';
import {scale, type Marker, type WindowState} from './timeline';

export const plotHeight = 390;
export const plotBottom = (combined: boolean) => (combined ? 174 : 124);
export function markerGroups(
  markers: Marker[],
  {end, span}: WindowState,
  lens: boolean,
  showFuture: boolean,
  combined: boolean,
) {
  const groups: {x: number; y: number; items: Marker[]; first: number}[] = [];
  for (const kind of ['carb', 'bolus'] as const) {
    let last: (typeof groups)[number] | undefined;
    markers.forEach((m, i) => {
      if (m.kind !== kind) {
        return;
      }
      const x =
        32 +
        historyWidth(showFuture) * scale((m.time - end + span) / span, lens);
      if (last && x - last.x < 36) {
        last.items.push(m);
        return;
      }
      last = {
        x,
        y: plotBottom(combined) + (kind === 'carb' ? 15 : 39),
        items: [m],
        first: i,
      };
      groups.push(last);
    });
  }
  return groups;
}
