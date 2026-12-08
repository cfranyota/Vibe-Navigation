// The lane model: how many lanes the route's road has at every metre, which way they go,
// where each lane sits (metres right of the route line), where the paved edges are, and
// which lane our own car plans to be in. Built from the Mapbox Directions response (road
// class, one-way-ness and per-intersection lane lists), with sensible defaults from the
// road class wherever Directions has no lane data. Pure functions: no map, no DOM, so the
// node tests (test/) can run them.

const DEG = Math.PI / 180;
const R_EARTH = 6371008.8;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapPi = (a) => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
const angDiff = (a, b) => wrapPi(b - a);
export function toXY(ll, ref) {
  const k = DEG * R_EARTH;
  return [(ll[0] - ref[0]) * k * Math.cos(ref[1] * DEG), (ll[1] - ref[1]) * k];
}

export const LANE = 1.7;            // metres right of the road centreline (our lane on two-way roads)
export const ONCOMING_LANE = 2.1;   // a little wider than the ego lane so passing cars don't read as touching

// Route.project, but only scanning forward from a hint segment (intersections arrive in order).
export function projectNear(route, p, from) {
  let best = Infinity, bd = 0, bi = from;
  const end = Math.min(route.pts.length - 1, from + 3000);
  for (let i = Math.max(0, from - 2); i < end; i++) {
    const a = route.pts[i], b = route.pts[i + 1];
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const L2 = vx * vx + vy * vy;
    const t = L2 > 0 ? clamp(((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2, 0, 1) : 0;
    const qx = a[0] + vx * t - p[0], qy = a[1] + vy * t - p[1];
    const d2 = qx * qx + qy * qy;
    if (d2 < best) { best = d2; bd = route.cum[i] + t * Math.sqrt(L2); bi = i; }
  }
  return { d: bd, dist: Math.sqrt(best), i: bi };
}

/* ───────────────────────── lanes ───────────────────────── */
// Each stretch of the route is either two-way (the route line is the road's centre: our
// lanes on the right, oncoming lanes on the left) or one-way / divided (freeways, ramps,
// divided highways, one-way streets: the line runs down our own carriageway and every lane
// goes our way, so nothing comes the other way beside us). Lane 0 is the rightmost lane in
// a car's own direction of travel.
export const LANE_W = 3.6;              // lane width on freeways and one-way streets
export const LANE_STEP = 2;             // metres between lane samples along the route
export const MAX_LANES = 5;
export const DIVIDED = new Set(['motorway', 'trunk', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);
export const TURNISH = new Set(['turn', 'end of road', 'fork', 'off ramp', 'on ramp', 'merge', 'roundabout', 'rotary']);

export function boxBlur(a, r, passes = 2) {
  const T = a instanceof Float64Array ? Float64Array : Float32Array;
  let src = T.from(a);
  const n = src.length, w = 2 * r + 1;
  for (let p = 0; p < passes; p++) {
    const dst = new T(n);
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[clamp(k, 0, n - 1)];
    for (let i = 0; i < n; i++) {
      dst[i] = sum / w;
      sum += src[Math.min(n - 1, i + r + 1)] - src[Math.max(0, i - r)];
    }
    src = dst;
  }
  return src;
}

// Road class, one-way-ness and lane counts at every Directions intersection along the route.
export function roadMarks(route, legs) {
  const marks = [];
  let hint = 0;
  for (const leg of legs) for (const s of leg.steps) {
    const xs = s.intersections || [];
    // Turning onto a street: when its other half (straight across from where we leave the
    // junction) may not be entered, the street only runs our way.
    let oneway = false;
    const x0 = xs[0];
    if (x0?.bearings && x0.out != null) {
      const ob = x0.bearings[x0.out];
      let best = -1, bd = 1e9;
      x0.bearings.forEach((b, i) => {
        if (i === x0.out || i === x0.in) return;
        const dd = Math.abs((((b - ob - 180) % 360) + 540) % 360 - 180);
        if (dd < bd) { bd = dd; best = i; }
      });
      oneway = best >= 0 && bd < 20 && x0.entry?.[best] === false;
    }
    for (const x of xs) {
      const pr = projectNear(route, toXY(x.location, route.ref), hint);
      hint = pr.i;
      if (pr.dist > 15) continue;
      const cls = x.mapbox_streets_v8?.class || '';
      const div = DIVIDED.has(cls) || (x.classes || []).includes('motorway');
      marks.push({ d: pr.d, cls, div, oneway: div || oneway, lanes: x.lanes?.length || 0 });
    }
  }
  return marks.sort((a, b) => a.d - b.d);
}

export const defaultLanes = (cls, oneway) =>
  cls === 'motorway' ? 3 : cls === 'trunk' ? 2 : cls.endsWith('_link') ? 1 : oneway ? 2 : cls === 'primary' ? 2 : 1;

export function buildLanes(route, legs, steps) {
  const marks = roadMarks(route, legs);
  if (!marks.length) marks.push({ d: 0, cls: '', div: false, oneway: false, lanes: 0 });
  const segs = [];
  marks.forEach((m, k) => {
    const prev = segs[segs.length - 1];
    const { cls, oneway: ow, div } = m;
    // `lanes` lists the lanes approaching the next junction (turn pockets included).
    let n = marks[k + 1]?.lanes || 0;
    if (n) n = cls === 'motorway' || cls === 'trunk' ? clamp(n, 2, MAX_LANES) : cls.endsWith('_link') ? clamp(n, 1, 2) : ow ? clamp(n, 1, 4) : n >= 3 ? 2 : 1;
    else n = prev && prev.cls === cls && prev.ow === ow ? prev.n : defaultLanes(cls, ow);
    segs.push({ a: k ? m.d : 0, ow, div, cls, n });
  });

  const N = Math.max(2, Math.ceil(route.length / LANE_STEP) + 1);
  const ow = new Uint8Array(N), cnt = new Uint8Array(N), div = new Uint8Array(N), segOf = new Uint16Array(N);
  let maxC = 1, anyTwoWay = false;
  for (let i = 0, k = 0; i < N; i++) {
    const d = i * LANE_STEP;
    while (k + 1 < segs.length && segs[k + 1].a <= d) k++;
    ow[i] = segs[k].ow ? 1 : 0; cnt[i] = segs[k].n; div[i] = segs[k].div ? 1 : 0; segOf[i] = k;
    maxC = Math.max(maxC, cnt[i]);
    if (!ow[i]) anyTwoWay = true;
  }
  const raw = (dir, r, i) => {
    const c = cnt[i], q = Math.min(r, c - 1);
    if (ow[i] && dir === 1) return ((c - 1) / 2 - q) * LANE_W;
    return dir === 1 ? LANE + (c - 1 - q) * 3.4 : -(ONCOMING_LANE + (c - 1 - q) * 3.4);
  };
  const R = 14;   // smoothing radius in samples: lane shifts blend over ~60 m
  const tmp = new Float32Array(N);
  const lanesFor = (dir) => {
    const out = [];
    for (let r = 0; r < MAX_LANES; r++) {
      if (r >= maxC) { out.push(out[maxC - 1]); continue; }
      for (let i = 0; i < N; i++) tmp[i] = raw(dir, r, i);
      out.push(boxBlur(tmp, R));
    }
    return out;
  };
  const fwd = lanesFor(1), back = anyTwoWay ? lanesFor(-1) : null;
  // The paved road's edges (outer side of the outermost lanes), blended like the lanes are.
  const eL = new Float32Array(N), eR = new Float32Array(N), tw = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const c = cnt[i];
    if (ow[i]) { eR[i] = (c * LANE_W) / 2; eL[i] = -eR[i]; tw[i] = 0; }
    else { eR[i] = LANE + (c - 1) * 3.4 + 1.7; eL[i] = -(ONCOMING_LANE + (c - 1) * 3.4 + 1.7); tw[i] = 1; }
  }
  const edgeL = boxBlur(eL, R), edgeR = boxBlur(eR, R), twoW = boxBlur(tw, R);

  // Our own lane plan: keep right (middle lane on big freeways), move over well before
  // every turn or exit, start in the right lane after joining a freeway, and pull to the
  // right for the destination.
  const lane = new Int8Array(N);
  const need = new Int8Array(N).fill(-1);   // lane every car following the route must be in
  for (let i = 0; i < N; i++) lane[i] = ow[i] && cnt[i] >= 3 ? 1 : 0;
  const idx = (d) => clamp(Math.round(d / LANE_STEP), 0, N - 1);
  const mark = (a, b, side, req = false) => {
    for (let i = idx(a); i <= idx(b); i++) { lane[i] = side === 'left' ? cnt[i] - 1 : 0; if (req) need[i] = lane[i]; }
  };
  segs.forEach((s, k) => {
    if (k && (s.cls === 'motorway' || s.cls === 'trunk') && segs[k - 1].cls.endsWith('_link')) mark(s.a, s.a + 450, 'right');
  });
  for (const s of steps) {
    if (!TURNISH.has(s.type) && !(s.type === 'continue' && /^(left|right)$/.test(s.mod || ''))) continue;
    if (s.type === 'merge' || s.type === 'on ramp') continue;
    const side = /left|uturn/.test(s.mod || '') ? 'left' : /right/.test(s.mod || '') ? 'right' : null;
    if (!side) continue;
    mark(s.d - (div[idx(s.d)] ? 800 : 170), s.d, side, true);
  }
  mark(route.length - 120, route.length, 'right');
  for (let i = 0; i < N; i++) { lane[i] = Math.min(lane[i], cnt[i] - 1); tmp[i] = raw(1, lane[i], i); }
  const ego = boxBlur(tmp, R);

  const interp = (arr, d) => {
    const f = clamp(d / LANE_STEP, 0, N - 1), i = Math.floor(f), t = f - i;
    return i + 1 < N ? arr[i] + (arr[i + 1] - arr[i]) * t : arr[i];
  };
  return {
    segs,
    count: (d) => cnt[idx(d)],
    edges: (d) => [interp(edgeL, d), interp(edgeR, d)],
    twoWayW: (d) => interp(twoW, d),
    cls: (d) => segs[segOf[idx(d)]].cls,
    need: (d) => need[idx(d)],
    oneway: (d) => ow[idx(d)] === 1,
    divided: (d) => div[idx(d)] === 1,
    // Metres right of the route line for lane r of traffic heading `dir`.
    off: (dir, r, d) => (dir === 1 || back ? interp((dir === 1 ? fwd : back)[clamp(r, 0, MAX_LANES - 1)], d) : -ONCOMING_LANE),
    ego: (d) => interp(ego, d),
    // Lanes our car uses anywhere between a and b.
    egoSpan(a, b) {
      let lo = 9, hi = -1;
      for (let i = idx(Math.min(a, b)), e = idx(Math.max(a, b)); i <= e; i++) { lo = Math.min(lo, lane[i]); hi = Math.max(hi, lane[i]); }
      return [lo, hi];
    },
    twoWay(a, b) {
      for (let i = idx(Math.min(a, b)), e = idx(Math.max(a, b)); i <= e; i++) if (ow[i]) return false;
      return true;
    },
  };
}

// Painted turn arrows from Directions' lane lists. Each intersection that has `lanes` lists
// the lanes approaching it from the left to the right with their turn indications. Our lane
// model can have fewer lanes there (a two-way street's left-turn pocket is folded into our
// one lane), so the lists are matched from the right: our lane r is Directions' lane
// n − 1 − r, and our leftmost lane also takes every indication of the lanes left of it.
// Returns [{ d, lanes: [{ r, ind: ['left', 'straight'] }] }] for traffic heading with the route.
export function laneArrows(route, legs, lanes) {
  const out = [];
  let hint = 0, prevD = -1e9;
  for (const leg of legs) for (const s of leg.steps) for (const x of s.intersections || []) {
    const pr = projectNear(route, toXY(x.location, route.ref), hint);
    hint = pr.i;
    if (pr.dist > 15) continue;
    const gapBefore = pr.d - prevD;
    prevD = pr.d;
    if (!x.lanes?.length || pr.d < 20) continue;
    // Junctions a few metres apart (both halves of a divided street) share one approach.
    if (out.length && pr.d - out[out.length - 1].d < 30) continue;
    const c = lanes.count(Math.max(0, pr.d - 25));
    const n = x.lanes.length;
    const marks = [];
    for (let r = 0; r < c; r++) {
      const i = n - 1 - r;
      if (i < 0) break;
      const ind = new Set(x.lanes[i].indications || []);
      if (r === c - 1) for (let j = 0; j < i; j++) (x.lanes[j].indications || []).forEach((v) => ind.add(v));
      ind.delete('none');
      if (ind.size) marks.push({ r, ind: [...ind] });
    }
    if (marks.length) out.push({ d: pr.d, lanes: marks, room: gapBefore });
  }
  return out;
}

// Stop signs, yield signs and railway crossings on our approach, from Directions.
// Returns [{ d, kind: 'stop' | 'yield' | 'rail' }] (d: the intersection's route distance).
export function trafficControls(route, legs) {
  const all = [];
  let hint = 0;
  for (const leg of legs) for (const s of leg.steps) for (const x of s.intersections || []) {
    const pr = projectNear(route, toXY(x.location, route.ref), hint);
    hint = pr.i;
    if (pr.dist <= 15) all.push({ d: pr.d, x });
  }
  // Railway crossings get markings only away from street junctions (a real grade
  // crossing); tracks crossing at a junction are tram or cable car lines.
  const junctionNear = (d) => all.some((o) => (o.x.bearings?.length ?? 0) >= 3 && Math.abs(o.d - d) < 30);
  const out = [];
  for (const { d, x } of all) {
    if (d < 12) continue;
    const kind = x.stop_sign ? 'stop' : x.yield_sign ? 'yield' : x.railway_crossing && !junctionNear(d) ? 'rail' : null;
    const last = out[out.length - 1];
    if (kind && !(last && last.kind === kind && d - last.d < 20)) out.push({ d, kind });
  }
  return out;
}

/**
 * Medians on divided roads. Dual carriageways are mapped as two one-way roads; when the
 * other half runs parallel to ours (same name, the opposite way) just left of our road,
 * the space between the two is a median. `samples` are points of such opposite roads as
 * { d, off, half } (route distance, metres right of the route line — negative is left —
 * and that road's half width); `leftEdge(d)` is our paved left edge (negative). Returns
 * runs [{ a, b, w }] with the median's width w, in 10 m bins, gaps under 25 m bridged.
 */
export function medianRuns(samples, leftEdge, { bin = 10, minW = 0.8, maxW = 14 } = {}) {
  const bins = new Map();
  for (const { d, off, half } of samples) {
    if (off >= 0) continue;
    const w = -off - half - -leftEdge(d);
    if (w < minW || w > maxW) continue;
    const k = Math.floor(d / bin);
    const cur = bins.get(k);
    if (cur == null || w < cur) bins.set(k, w);
  }
  const keys = [...bins.keys()].sort((a, b) => a - b);
  const runs = [];
  for (const k of keys) {
    const last = runs[runs.length - 1];
    if (last && k * bin - last.b <= 25) { last.b = (k + 1) * bin; last.ws.push(bins.get(k)); }
    else runs.push({ a: k * bin, b: (k + 1) * bin, ws: [bins.get(k)] });
  }
  return runs.filter((r) => r.b - r.a >= 20).map(({ a, b, ws }) => {
    ws.sort((x, y) => x - y);
    return { a, b, w: clamp(ws[ws.length >> 1], minW, maxW) };
  });
}
