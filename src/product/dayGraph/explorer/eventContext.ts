import {at, hour, type Marker, type Series} from './timeline';

// A display lookback, not an insulin action or absorption duration.
// Aggregate loads cannot establish a remainder for an individual record.
export const contextHours = 6;
export function activeContext(data: Series, cursor: number) {
  const iob = at(data.iobPoints, cursor);
  const cob = at(data.cobPoints, cursor);
  const bolus = at(data.bolusPoints, cursor);
  const currentBolus = bolus && bolus.x === iob?.x ? bolus : undefined;
  function candidates(kind: Marker['kind']) {
    const carbs = kind === 'carb';
    const reading = carbs ? cob : currentBolus ?? iob;
    if (!reading || reading.y <= 0) {
      return [];
    }
    // Net IOB may contain negative basal. Only a bolus-specific zero
    // can exclude earlier boluses. COB has its own independent clock.
    const points = carbs ? data.cobPoints : data.bolusPoints;
    let since = cursor - contextHours * hour;
    for (let i = points.length - 1; i >= 0; i--) {
      const p = points[i]!;
      if (p.x < since) {
        break;
      }
      if (p.x <= reading.x && p.y === 0) {
        since = p.x;
        break;
      }
    }
    return data.markers.filter(
      m =>
        m.kind === kind &&
        m.time >= since &&
        m.time <= reading.x &&
        m.value > 0,
    );
  }
  const meals = candidates('carb'),
    boluses = candidates('bolus');
  return {
    iob,
    cob,
    bolus: currentBolus,
    markers: new Set([...meals, ...boluses].sort((a, b) => b.time - a.time)),
  };
}
