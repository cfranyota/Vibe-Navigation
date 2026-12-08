// Shared fixtures: a straight route heading east and Directions-shaped legs along it.
const DEG = Math.PI / 180;
const R_EARTH = 6371008.8;
export const REF = [-122.4, 37.79];

/** [lon, lat] of a point x metres east, y metres north of REF. */
export function ll(x, y = 0) {
  const k = DEG * R_EARTH;
  return [REF[0] + x / (k * Math.cos(REF[1] * DEG)), REF[1] + y / k];
}

/**
 * A straight route `len` metres long heading due east, with the parts of the app's Route
 * the lane and road code use (pts/cum in metres, pointAt, headingAt, index).
 */
export function straightRoute(len, step = 50) {
  const pts = [], cum = [];
  for (let d = 0; d < len; d += step) { pts.push([d, 0]); cum.push(d); }
  pts.push([len, 0]); cum.push(len);
  return {
    ref: REF, pts, cum, length: len, coords: pts.map(([x, y]) => ll(x, y)),
    pointAt: (d) => [Math.max(0, Math.min(len, d)), 0],
    headingAt: () => Math.PI / 2,
    index(d) { let i = 0; while (i < cum.length - 2 && cum[i + 1] <= d) i++; return i; },
  };
}

/**
 * One leg with one step per intersection. `xs`: [{ d, cls, lanes, oneway, ...flags }]
 * lanes: list of indication arrays, left to right (Directions order).
 * oneway: the street straight ahead can't be entered from the other side.
 */
export function legsWith(xs) {
  return [{
    steps: xs.map((x) => ({
      name: x.name ?? 'Test Street',
      maneuver: { type: 'continue' },
      intersections: [{
        location: ll(x.d, 0),
        // We arrive from the south (bearing 180) and leave east (90). The street's other
        // half (270, straight across from where we leave) can't be entered on a one-way.
        bearings: x.bearings ?? [90, 180, 270, 0], in: 1, out: 0,
        entry: x.bearings ? x.bearings.map(() => true) : [true, false, !x.oneway, true],
        mapbox_streets_v8: { class: x.cls ?? 'secondary' },
        ...(x.lanes ? { lanes: x.lanes.map((ind) => ({ indications: ind, valid: true, active: false })) } : {}),
        ...(x.stop ? { stop_sign: true } : {}),
        ...(x.yield ? { yield_sign: true } : {}),
        ...(x.rail ? { railway_crossing: true } : {}),
      }],
    })),
  }];
}
