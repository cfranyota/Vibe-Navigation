// The road we drive on, drawn from the same lane model the cars use, so every car is
// always inside a painted lane: asphalt, lane lines, the centre line, curbs, sidewalks,
// concrete barriers on freeways, medians on divided roads, crosswalks with stop lines at
// signals, stop lines at stop signs, yield teeth, railway crossing markings, and turn
// arrows in each lane before junctions (from Directions' lane data). Built as GeoJSON for a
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
const ARROW_L = 5;         // painted turn arrow length (metres; real ones are 5–7 m)
export const SIGN_STOP = 8.5;   // metres before a stop/yield intersection's centre where its line is painted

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
  raised('nd-median', 'median', '#56704a', 0.15);
}

/** Kerb-to-kerb width in metres of a street of class `cls` (the same table the city layers use). */
export function roadWidth(cls, oneway) {
  const t = {
    motorway: [11.5, 11.5], trunk: [10.5, 14.5], primary: [10.5, 14.5], secondary: [7.5, 11], tertiary: [7, 10],
    service: [4.5, 4.5],
  };
  if (cls.endsWith('_link')) return 5;
  if (['street', 'street_limited', 'residential', 'unclassified', 'living_street'].includes(cls)) return oneway ? 6.5 : 9;
  const w = t[cls];
  return w ? w[oneway ? 0 : 1] : 0;
}

/**
 * A painted lane arrow as polygons in arrow-local metres: u along the lane (0 at the tail,
 * ARROW_L at the tip), v to the right. `ind` lists Mapbox lane indications
 * ('straight', 'left', 'slight left', 'sharp left', 'uturn', and the right-hand ones).
 */
export function arrowShape(ind) {
  const polys = [];
  const bar = (a, b, w = 0.3) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    const nx = (-dy / L) * w / 2, ny = (dx / L) * w / 2;
    polys.push([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]]);
  };
  const head = (at, dir, len = 1.4, half = 0.55) => {
    const L = Math.hypot(dir[0], dir[1]) || 1, ux = dir[0] / L, uy = dir[1] / L;
    polys.push([[at[0] - uy * half, at[1] + ux * half], [at[0] + ux * len, at[1] + uy * len], [at[0] + uy * half, at[1] - ux * half]]);
  };
  const stemTo = (u) => bar([0, 0], [u + 0.1, 0]);
  const branch = (side, kind) => {
    // side: -1 left, +1 right. Bends leave the stem at u0 and end at `end`, heading `dir`.
    const u0 = 2.2;
    // Kept within ±1.5 m of the lane centre so arrows fit narrow (3.3 m) city lanes.
    const shapes = {
      turn: { end: [2.9, 0.55], dir: [0.15, 1] },
      slight: { end: [3.4, 0.5], dir: [1, 0.55] },
      sharp: { end: [2.4, 0.6], dir: [-0.45, 1] },
    }[kind];
    const end = [shapes.end[0], shapes.end[1] * side], dir = [shapes.dir[0], shapes.dir[1] * side];
    stemTo(u0);
    bar([u0, 0], end);
    head(end, dir, 0.95, 0.45);
  };
  for (const raw of ind) {
    const i = String(raw).toLowerCase();
    const side = i.includes('left') ? -1 : i.includes('right') ? 1 : 0;
    if (i === 'straight') { stemTo(ARROW_L - 1.5); head([ARROW_L - 1.5, 0], [1, 0], 1.5, 0.55); }
    else if (i === 'uturn') {
      const s = -1;
      stemTo(3.2);
      bar([3.2, 0], [3.6, 0.45 * s]); bar([3.6, 0.45 * s], [3.2, 0.95 * s]); bar([3.2, 0.95 * s], [2.4, 1.0 * s]);
      head([2.4, 1.0 * s], [-1, 0], 1.1, 0.45);
    } else if (side && i.startsWith('slight')) branch(side, 'slight');
    else if (side && i.startsWith('sharp')) branch(side, 'sharp');
    else if (side) branch(side, 'turn');
  }
  return polys;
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
  // Bridge parapets: a low pale wall line along both sides of every road bridge.
  const bridge = ['any', ['==', ['get', 'structure'], 'bridge'], ['==', ['get', 'is_bridge'], true]];
  line('nd-city-rail', [bridge], { 'line-color': '#b9b6ae', 'line-width': m(0.45), 'line-gap-width': m(['+', W, 1.4]), 'line-emissive-strength': 0.3 });

  // Zebra crosswalks wherever the map has a pedestrian crossing: a 3 m wide dashed line
  // along the crossing paints white bars parallel to the traffic (0.6 m bars, 0.6 m apart).
  // Crossings are paths, so they get their own filter (no road width).
  const XW = 3;
  addLayer({
    id: 'nd-city-crosswalk', type: 'line', source, 'source-layer': sourceLayer, slot: 'middle', minzoom: 15,
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'type'], 'crossing'], ['!', tunnel]],
    layout: { 'line-cap': 'butt' },
    paint: { ...paintLine('#e6e5df'), 'line-width': m(XW), 'line-dasharray': [0.6 / XW, 0.6 / XW], 'line-opacity': 0.92 },
  });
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
 *   lane(dir, r, d) → offset of lane r for traffic heading dir, count(d) → lanes our way,
 *   gaps: [{ a, b, side }], signals: [d], stopAt (metres before a signal's centre where the
 *   stop line is), and optionally medians: [{ a, b, w }], controls: [{ d, kind }],
 *   arrows: [{ d, room, lanes: [{ r, ind }] }], signStop }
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
  const medians = R.medians || [];
  const medianAt = (d) => medians.some((m) => d > m.a && d < m.b);

  // Asphalt, with shoulders on freeways.
  strip(d0, d1, (d) => L(d) - (fwy(d) ? 1.0 : 0), (d) => Rt(d) + (fwy(d) ? 2.6 : 0), 'asphalt');

  // Roadside, each side: curb and sidewalk (city), or a barrier (freeway).
  for (const side of [1, -1]) {
    const edge = side > 0 ? Rt : (d) => -L(d);
    const o = (f) => (d) => side * f(d);
    for (const [a, b] of runs(d0, d1, (d) => !fwy(d) && !gapAt(d, side) && !(side < 0 && medianAt(d)))) {
      strip(a, b, o(edge), o((d) => edge(d) + CURB), 'curb');
      strip(a, b, o((d) => edge(d) + CURB), o((d) => edge(d) + CURB + WALK), 'walk');
    }
    // Freeways: a concrete barrier beyond each shoulder (bridges and city freeways alike).
    for (const [a, b] of runs(d0, d1, fwy)) {
      const sh = side > 0 ? 2.6 : 1.0;
      strip(a, b, o((d) => edge(d) + sh), o((d) => edge(d) + sh + 0.45), 'barrier');
    }
  }

  // Medians (left of a divided road's carriageway): curb, planted strip, curb.
  for (const m of medians) {
    const a = Math.max(d0, m.a), b = Math.min(d1, m.b);
    if (b - a < 2) continue;
    strip(a, b, L, (d) => L(d) - CURB, 'curb');
    strip(a, b, (d) => L(d) - CURB, (d) => L(d) - m.w + CURB, 'median');
    strip(a, b, (d) => L(d) - m.w + CURB, (d) => L(d) - m.w, 'curb');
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

  // Shapes painted on the road in arrow/marking-local metres (u along the road from d,
  // v to the right of `off`), turned into polygons that follow the road.
  const paintAt = (polys, d, off) => {
    for (const poly of polys) {
      const ring = poly.map(([u, v]) => at(d + u, off(d + u) + v));
      ring.push(ring[0]);
      feats.push({ type: 'Feature', properties: { k: 'paint' }, geometry: { type: 'Polygon', coordinates: [ll(ring)] } });
    }
  };
  const ourSpan = (d) => [two(d) ? -0.2 : L(d) + 0.3, Rt(d) - 0.3];

  // Stop lines at stop signs, yield teeth at yield signs, railway crossing markings.
  for (const c of R.controls || []) {
    if (c.d < d0 - 40 || c.d > d1 + 40) continue;
    const line = c.d - (R.signStop ?? SIGN_STOP);
    if (c.kind === 'stop' && line > d0 && line < d1) {
      const [lo, hi] = ourSpan(line);
      strip(line - 0.5, line, () => lo, () => hi, 'paint');
    } else if (c.kind === 'yield' && line > d0 && line < d1) {
      const [lo, hi] = ourSpan(line);
      for (let x = lo + 0.15; x + 0.6 <= hi; x += 0.9) paintAt([[[0, x], [0, x + 0.6], [-0.9, x + 0.3]]], line, () => 0);
    } else if (c.kind === 'rail') {
      // US-style: stop line ~5 m before the tracks, a big X in each of our lanes ~25 m before.
      const stop = c.d - 5, xd = c.d - 28;
      if (stop > d0 && stop < d1) { const [lo, hi] = ourSpan(stop); strip(stop - 0.5, stop, () => lo, () => hi, 'paint'); }
      if (xd - 4 > d0 && xd + 4 < d1) {
        for (let r = 0; r < R.count(xd); r++) {
          const off = (d) => R.lane(1, r, d);
          paintAt([
            [[-4, -1.1], [-3.6, -1.4], [4, 1.1], [3.6, 1.4]],
            [[-4, 1.1], [-3.6, 1.4], [4, -1.1], [3.6, -1.4]],
          ], xd, off);
          strip(xd - 6.3, xd - 6, (d) => off(d) - 1.5, (d) => off(d) + 1.5, 'paint');
          strip(xd + 6, xd + 6.3, (d) => off(d) - 1.5, (d) => off(d) + 1.5, 'paint');
        }
      }
    }
  }

  // Turn arrows in each of our lanes before a junction (two per lane when there's room).
  for (const A of R.arrows || []) {
    if (A.d < d0 - 10 || A.d - 60 > d1) continue;
    const sig = (R.signals || []).some((s) => Math.abs(s - A.d) < 15);
    const ctl = (R.controls || []).some((c) => c.kind !== 'rail' && Math.abs(c.d - A.d) < 15);
    const lineAt = sig ? R.stopAt : ctl ? (R.signStop ?? SIGN_STOP) : 6;
    const tips = [A.d - lineAt - 3];
    if ((A.room ?? 0) > lineAt + 45) tips.push(A.d - lineAt - 30);
    for (const tip of tips) {
      const base = tip - ARROW_L;
      if (base < d0 || tip > d1) continue;
      for (const { r, ind } of A.lanes) {
        if (r >= R.count(base)) continue;
        paintAt(arrowShape(ind), base, (d) => R.lane(1, r, d));
      }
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
