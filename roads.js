// The road we drive on, drawn from the same lane model the cars use, so every car is
// always inside a painted lane: asphalt, lane lines, the centre line, curbs, sidewalks,
// concrete barriers on freeways, and crosswalks with stop lines at signals. Built as GeoJSON for a
// window of the route around the car and drawn with Mapbox layers under the route line.
//
// Offsets are metres right of the route's centre line (negative = left). Lane 0 is the
// rightmost lane in its own direction of travel.

const STEP = 1;            // metres between samples along the route
const CURB = 0.2;          // curb width
const WALK = 2.2;          // sidewalk width
const LINE_W = 0.13;       // painted line width
const FREEWAY = /^(motorway|trunk)/;
const MINOR = new Set(['street', 'street_limited', 'service', 'residential', 'tertiary', '']);   // no edge lines

export const roadEmpty = () => ({ type: 'FeatureCollection', features: [] });

/** Mapbox layers for the road, inserted before `before`. ppm(z): pixels per metre at zoom z. */
export function addRoadLayers(addLayer, before, ppm) {
  const metres = (m) => ['interpolate', ['exponential', 2], ['zoom'], 14, m * ppm(14), 22, m * ppm(22)];
  const fill = (id, kind, color, extra = {}) => addLayer({
    id, type: 'fill', source: 'nd-road', slot: 'middle', filter: ['==', ['get', 'k'], kind],
    paint: { 'fill-color': color, 'fill-antialias': true, ...extra },
  }, before);
  fill('nd-asphalt', 'asphalt', '#2f3136');
  fill('nd-paint', 'paint', '#e6e5df', { 'fill-emissive-strength': 0.6 });
  const lineColor = ['match', ['get', 'c'], 'y', '#e0b12e', '#e6e5df'];
  addLayer({
    id: 'nd-line', type: 'line', source: 'nd-road', slot: 'middle', filter: ['==', ['get', 'k'], 'line'],
    layout: { 'line-join': 'round' },
    paint: { 'line-color': lineColor, 'line-width': metres(LINE_W), 'line-emissive-strength': 0.6 },
  }, before);
  addLayer({
    id: 'nd-dash', type: 'line', source: 'nd-road', slot: 'middle', filter: ['==', ['get', 'k'], 'dash'],
    paint: { 'line-color': lineColor, 'line-width': metres(LINE_W), 'line-dasharray': [3 / LINE_W, 9 / LINE_W], 'line-emissive-strength': 0.6 },
  }, before);
  const raised = (id, kind, color, h) => addLayer({
    id, type: 'fill-extrusion', source: 'nd-road', slot: 'middle', filter: ['==', ['get', 'k'], kind],
    paint: { 'fill-extrusion-color': color, 'fill-extrusion-height': h, 'fill-extrusion-base': 0, 'fill-extrusion-vertical-gradient': false },
  }, before);
  raised('nd-walk', 'walk', '#c9c5bd', 0.13);
  raised('nd-curb', 'curb', '#c4c0b6', 0.16);
  raised('nd-barrier', 'barrier', '#b8b5ad', 0.85);
}

/**
 * Every other street in view, from the map's own road data: sidewalks, curbs, asphalt,
 * double yellow centre lines, white edge lines and dashed lane lines, all in real metres.
 * Widths come from the road's class (and whether it's one-way). Added before the route's
 * own road layers so the road we're on draws on top. `src` is { source, sourceLayer }.
 */
export function addCityRoadLayers(addLayer, ppm, { source, sourceLayer }) {
  const cls = ['coalesce', ['get', 'class'], ['get', 'kind_detail'], ''];
  const one = ['any', ['==', ['get', 'oneway'], 'true'], ['==', ['get', 'oneway'], true], ['==', ['get', 'oneway'], 'yes']];
  const tunnel = ['any', ['==', ['get', 'structure'], 'tunnel'], ['==', ['get', 'is_tunnel'], true]];
  const either = (a, b) => ['case', one, a, b];
  const LINKS = ['motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'];
  const STREETS = ['street', 'street_limited', 'residential', 'unclassified', 'living_street'];
  // Kerb-to-kerb width in metres.
  const W = ['match', cls,
    'motorway', 11.5, 'trunk', either(10.5, 14.5), 'primary', either(10.5, 14.5),
    'secondary', either(7.5, 11), 'tertiary', either(7, 10),
    LINKS, 5, STREETS, either(6.5, 9), 'service', 4.5, 0];
  const FAST = ['motorway', 'trunk', ...LINKS];
  const fast = ['match', cls, FAST, true, false];
  const m = (w) => ['interpolate', ['exponential', 2], ['zoom'], 14, ['*', w, ppm(14)], 22, ['*', w, ppm(22)]];
  const base = ['all', ['==', ['geometry-type'], 'LineString'], ['!', tunnel], ['>', W, 0]];
  const line = (id, filter, paint, layout = {}) => addLayer({
    id, type: 'line', source, 'source-layer': sourceLayer, slot: 'middle', minzoom: 14,
    filter: ['all', base, ...filter], layout: { 'line-join': 'round', ...layout }, paint,
  });
  const paintLine = (color) => ({ 'line-color': color, 'line-emissive-strength': 0.6 });

  // Sidewalk, then curb, then asphalt: at a crossing the asphalt of each street covers the
  // other's curbs and sidewalks, so corners open up like real intersections.
  line('nd-city-walk', [['!', fast], ['!=', cls, 'service']], { 'line-color': '#d3cfc7', 'line-width': m(['+', W, 2 * (CURB + WALK)]) });
  line('nd-city-curb', [], { 'line-color': ['case', fast, '#9c9993', '#e2dfd8'], 'line-width': m(['+', W, ['case', fast, 1.2, 2 * CURB]]) });
  line('nd-city-asphalt', [], { 'line-color': '#2f3136', 'line-width': m(W) }, { 'line-cap': 'butt' });
  // White edge lines on fast and major roads (one line each side, via the gap width).
  line('nd-city-edge', [['match', cls, [...FAST, 'primary', 'secondary'], true, false]],
    { ...paintLine('#e6e5df'), 'line-width': m(LINE_W), 'line-gap-width': m(['-', W, 0.9]) });
  // Double yellow down the middle of two-way main roads.
  line('nd-city-centre', [['!', one], ['match', cls, ['trunk', 'primary', 'secondary', 'tertiary'], true, false]],
    { ...paintLine('#e0b12e'), 'line-width': m(0.11), 'line-gap-width': m(0.14) });
  // Dashed lane lines: offset from the middle by the lane layout (gap 0 = one line down the middle).
  const lanes = ['match', cls, 'motorway', 3.6, ['trunk', 'primary'], either(3.3, 6.6), ['secondary', 'tertiary'], either(0, -1), -1];
  line('nd-city-lanes', [['>=', lanes, 0]],
    { ...paintLine('#e6e5df'), 'line-width': m(LINE_W), 'line-gap-width': m(['max', lanes, 0]), 'line-dasharray': [3 / LINE_W, 9 / LINE_W] });
}

/** Is the road at d a freeway / ramp (no curbs, sidewalks or cross traffic)? */
export const isFreeway = (cls) => FREEWAY.test(cls) || cls.endsWith('_link');

/**
 * Where the roadside starts at d on one side (1 right, −1 left): the curb's road face,
 * where trees and poles stand, and whether there's a sidewalk.
 */
export function roadside(R, d, side) {
  const [L, Rt] = R.edges(d);
  const edge = side > 0 ? Rt : -L;
  const cls = R.cls(d);
  if (isFreeway(cls)) return { edge, tree: edge + 6, walk: false };
  return { edge, tree: edge + CURB + 0.75, walk: true };   // in a tree well near the curb
}

/**
 * GeoJSON for the road between d0 and d1.
 * R: {
 *   length, xy(d, off) → [x, y] metres, ll([x, y]) → [lon, lat], curv(d) → signed curvature
 *   (1/m, positive turning right), edges(d) → [left, right], twoWay(d) → 0..1, cls(d),
 *   lane(dir, r, d) → offset of lane r for traffic heading dir, gaps: [{ a, b, side }],
 *   signals: [d], stopAt (metres before a signal's centre where the stop line is) }
 */
export function roadFeatures(R, d0, d1) {
  d0 = Math.max(0, d0); d1 = Math.min(R.length, d1);
  const feats = [];
  if (d1 - d0 < 2) return { type: 'FeatureCollection', features: feats };

  // A point at offset `off`, pulled in on the inside of tight bends so edges never fold over.
  const at = (d, off) => {
    const k = R.curv(d);
    if (k * off > 0) off = Math.sign(off) * Math.min(Math.abs(off), 0.85 / Math.abs(k));
    return R.xy(d, off);
  };
  const samples = (a, b) => {
    const out = [];
    for (let d = a; d < b; d += STEP) out.push(d);
    out.push(b);
    return out;
  };
  // Stretches of [a, b] where pred(d) holds.
  const runs = (a, b, pred) => {
    const out = [];
    let start = null;
    for (const d of samples(a, b)) {
      if (pred(d)) { if (start == null) start = d; }
      else if (start != null) { if (d - start > 1.5) out.push([start, d]); start = null; }
    }
    if (start != null && b - start > 1.5) out.push([start, b]);
    return out;
  };
  const ll = (pts) => pts.map(R.ll);
  const line = (a, b, off, k, c) => {
    const pts = simplify(samples(a, b).map((d) => at(d, off(d))), 0.03);
    feats.push({ type: 'Feature', properties: { k, c }, geometry: { type: 'LineString', coordinates: ll(pts) } });
  };
  // A strip between two offset curves, in pieces of at most 80 m (keeps polygons simple).
  const strip = (a, b, o1, o2, k) => {
    for (let s = a; s < b - 0.2; s += 80) {
      const e = Math.min(b, s + 80.5);
      const ds = samples(s, e);
      const p1 = simplify(ds.map((d) => at(d, o1(d))), 0.03);
      const p2 = simplify(ds.map((d) => at(d, o2(d))), 0.03).reverse();
      const ring = [...p1, ...p2, p1[0]];
      feats.push({ type: 'Feature', properties: { k }, geometry: { type: 'Polygon', coordinates: [ll(ring)] } });
    }
  };
  const L = (d) => R.edges(d)[0], Rt = (d) => R.edges(d)[1];
  const fwy = (d) => isFreeway(R.cls(d));
  const gapAt = (d, side) => R.gaps.some((g) => g.side === side && d > g.a && d < g.b);

  // Asphalt, with shoulders on freeways.
  strip(d0, d1, (d) => L(d) - (fwy(d) ? 1.0 : 0), (d) => Rt(d) + (fwy(d) ? 2.6 : 0), 'asphalt');

  // Roadside, each side: curb and sidewalk (city), or a barrier (freeway).
  for (const side of [1, -1]) {
    const edge = side > 0 ? Rt : (d) => -L(d);
    const o = (f) => (d) => side * f(d);
    for (const [a, b] of runs(d0, d1, (d) => !fwy(d) && !gapAt(d, side))) {
      strip(a, b, o(edge), o((d) => edge(d) + CURB), 'curb');
      strip(a, b, o((d) => edge(d) + CURB), o((d) => edge(d) + CURB + WALK), 'walk');
    }
    // Freeways: a concrete barrier beyond each shoulder (bridges and city freeways alike).
    for (const [a, b] of runs(d0, d1, fwy)) {
      const sh = side > 0 ? 2.6 : 1.0;
      strip(a, b, o((d) => edge(d) + sh), o((d) => edge(d) + sh + 0.45), 'barrier');
    }
  }

  // Lane lines.
  const two = (d) => R.twoWay(d) > 0.5;
  for (const [a, b] of runs(d0, d1, two)) {                  // double yellow centre line
    line(a, b, () => -0.06, 'line', 'y');
    line(a, b, () => -0.34, 'line', 'y');
  }
  for (const dir of [1, -1]) {                               // dashed white between lanes
    for (let r = 0; r < 4; r++) {
      const apart = (d) => Math.abs(R.lane(dir, r, d) - R.lane(dir, r + 1, d)) > 2.6 && (dir === 1 || two(d));
      for (const [a, b] of runs(d0, d1, apart)) line(a, b, (d) => (R.lane(dir, r, d) + R.lane(dir, r + 1, d)) / 2, 'dash', 'w');
    }
  }
  // Edge lines: white on the right; on one-way roads and freeways a yellow one on the left.
  const edged = (d) => fwy(d) || !MINOR.has(R.cls(d)) || !two(d);
  for (const [a, b] of runs(d0, d1, edged)) line(a, b, (d) => Rt(d) - 0.3, 'line', 'w');
  for (const [a, b] of runs(d0, d1, (d) => !two(d))) line(a, b, (d) => L(d) + 0.3, 'line', 'y');
  for (const [a, b] of runs(d0, d1, (d) => two(d) && edged(d))) line(a, b, (d) => L(d) + 0.3, 'line', 'w');

  // Stop lines and crosswalks at signals, for both directions.
  for (const s of R.signals) {
    if (s < d0 - 15 || s > d1 + 15) continue;
    const stop = R.stopAt;
    for (const dir of [1, -1]) {
      if (dir === -1 && !two(s)) continue;
      const near = (x) => s - dir * x;                       // metres before the junction, for dir
      const zA = near(stop), zB = near(stop - 0.45);
      const [lo, hi] = dir === 1 ? [two(s) ? () => -0.2 : (d) => L(d) + 0.3, (d) => Rt(d) - 0.3] : [(d) => L(d) + 0.3, () => -0.2];
      strip(Math.min(zA, zB), Math.max(zA, zB), lo, hi, 'paint');
      const c0 = near(stop - 0.8), c1 = near(stop - 3.8);   // crosswalk: bars along the road
      const a = Math.min(c0, c1), b = Math.max(c0, c1);
      if (a < d0 || b > d1) continue;
      const left = L(s) + 0.4, right = Rt(s) - 0.4;
      for (let x = left; x + 0.6 <= right; x += 1.25) strip(a, b, () => x, () => x + 0.6, 'paint');
    }
  }
  return { type: 'FeatureCollection', features: feats };
}

// Douglas–Peucker on [x, y] points (metres).
function simplify(pts, tol) {
  const n = pts.length;
  if (n < 3) return pts;
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-9;
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const dd = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if (dd > best) { best = dd; bi = i; }
    }
    if (best > tol) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
