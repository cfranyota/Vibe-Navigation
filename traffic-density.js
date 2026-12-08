// How busy the simulated traffic is, from Mapbox's live traffic data. Pure functions (no
// map, no DOM), so the node tests (test/) can run them.
//
// Inputs come from the Directions response of the route (per-segment annotations, one per
// pair of route coordinates):
//   congestion_numeric  0 (free) … 100 (stopped), or null where Mapbox doesn't know
//   congestion          'low' | 'moderate' | 'heavy' | 'severe' | 'unknown' (fallback)
//   speed               current traffic speed in m/s
//   maxspeed            the limit, already turned into m/s per segment by the app
// and, near the car, from the mapbox-traffic-v1 tiles the map already shows (their
// `congestion` level), for when the route annotation has nothing.
//
// Outputs:
//   flowProfile → how fast traffic moves along the route, as a fraction of the limit
//   densityFor  → how many cars to show, how far apart, how big the bumper gap is

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** congestion level names → 0…100, the same scale as congestion_numeric. */
export const LEVEL_VALUE = { low: 12, moderate: 45, heavy: 72, severe: 92 };

/** Tunables. Everything is in metres, m/s or 0…100 congestion. */
export const DENSITY = {
  freeSpacing: 95,     // metres between cars in one lane when roads are empty
  jamSpacing: 10,      // … and when traffic is stopped (car length plus a short gap)
  freeGap: 9,          // bumper gap a following car settles at in free traffic
  jamGap: 3,           // … and in a jam
  window: 420,         // metres of road (behind + ahead of the car) the traffic pool covers
  unknown: 25,         // congestion assumed when there's no data (light, like before)
  minCars: 2,
};

/** Congestion 0…100 of segment i, or null when unknown. */
export function segmentCongestion(ann, i) {
  const n = ann.congNum?.[i];
  if (typeof n === 'number' && Number.isFinite(n)) return clamp(n, 0, 100);
  const v = LEVEL_VALUE[ann.cong?.[i]];
  return v ?? null;
}

/**
 * Length-weighted congestion over [d − behind, d + ahead] of the route.
 * ann: { cum: route distance at each coordinate, congNum?, cong? }.
 * Returns null when less than a quarter of that stretch has data.
 */
export function congestionAhead(ann, d, ahead = 400, behind = 60) {
  const { cum } = ann;
  const a = d - behind, b = d + ahead;
  let sum = 0, known = 0, total = 0;
  for (let i = 0; i < cum.length - 1; i++) {
    const s0 = Math.max(a, cum[i]), s1 = Math.min(b, cum[i + 1]);
    if (s1 <= s0) { if (cum[i] > b) break; continue; }
    const w = s1 - s0;
    total += w;
    const c = segmentCongestion(ann, i);
    if (c == null) continue;
    sum += c * w; known += w;
  }
  return total > 0 && known / total >= 0.25 ? sum / known : null;
}

/** Fraction of the limit traffic moves at, for a congestion value (used without speed data). */
export const speedForCongestion = (c) => 1 - 0.82 * smooth(18, 100, c);

/**
 * How fast traffic moves on each route segment, as a fraction of the speed limit
 * (0.15 … 1.05), smoothed over ~120 m so cars don't lurch at segment boundaries.
 * ann: { cum, limits (m/s per segment), speed? (m/s per segment), congNum?, cong? }.
 */
export function flowProfile(ann) {
  const n = ann.cum.length - 1;
  const raw = new Float32Array(Math.max(0, n));
  for (let i = 0; i < n; i++) {
    const lim = ann.limits?.[i] || 0;
    const sp = ann.speed?.[i];
    const c = segmentCongestion(ann, i);
    let k = speedForCongestion(c ?? DENSITY.unknown);
    // Mapbox's speed is an average that includes time spent waiting at lights and stop
    // signs, which the simulation already models; its square root is closer to how fast
    // cars move between stops. With a congestion level it only fine-tunes that level.
    if (typeof sp === 'number' && sp > 0 && lim > 0) {
      const ks = Math.sqrt(sp / lim);
      k = c == null ? clamp(ks, 0.3, 1.05) : clamp(ks, k - 0.15, k + 0.1);
    }
    raw[i] = clamp(k, 0.15, 1.05);
  }
  // Distance-weighted moving average over ±60 m.
  const out = new Float32Array(n);
  const mid = (i) => (ann.cum[i] + ann.cum[i + 1]) / 2;
  let lo = 0, hi = 0, sum = 0, wsum = 0;
  for (let i = 0; i < n; i++) {
    const m = mid(i);
    while (hi < n && mid(hi) <= m + 60) { const w = ann.cum[hi + 1] - ann.cum[hi]; sum += raw[hi] * w; wsum += w; hi++; }
    while (lo < hi && mid(lo) < m - 60) { const w = ann.cum[lo + 1] - ann.cum[lo]; sum -= raw[lo] * w; wsum -= w; lo++; }
    out[i] = wsum > 1e-6 ? sum / wsum : raw[i];
  }
  return out;
}

/**
 * How much traffic to show around the car.
 *   congestion  0…100 or null (unknown)
 *   lanes       lanes traffic can use near the car (ours plus oncoming)
 *   maxCars     the quality preset's cap
 * Returns { congestion, count, spacing, gap, speed } — spacing: metres between cars in
 * one lane; gap: bumper gap followers settle at; speed: fraction of the limit.
 */
export function densityFor({ congestion = null, lanes = 1, maxCars = 12 } = {}) {
  const c = congestion == null ? DENSITY.unknown : clamp(congestion, 0, 100);
  const t = c / 100;
  // Spacing falls off exponentially: half the gaps by ~moderate, nose to tail at severe.
  const spacing = DENSITY.freeSpacing * (DENSITY.jamSpacing / DENSITY.freeSpacing) ** t;
  const count = clamp(Math.round((DENSITY.window * Math.max(1, lanes)) / spacing), DENSITY.minCars, maxCars);
  return {
    congestion: c, count, spacing,
    gap: lerp(DENSITY.freeGap, DENSITY.jamGap, smooth(20, 95, c)),
    speed: speedForCongestion(c),
  };
}

/** Readable level for a congestion value (for the HUD and debugging). */
export function levelName(c) {
  if (c == null) return 'unknown';
  return c < 30 ? 'light' : c < 60 ? 'moderate' : c < 85 ? 'heavy' : 'severe';
}
