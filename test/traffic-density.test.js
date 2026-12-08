// Live traffic → simulated traffic density and speed (traffic-density.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segmentCongestion, congestionAhead, densityFor, flowProfile, speedForCongestion, levelName, DENSITY } from '../traffic-density.js';

// Route of n segments of `seg` metres each.
const cumOf = (n, seg = 50) => Array.from({ length: n + 1 }, (_, i) => i * seg);

test('numeric congestion wins over the level name; unknown is null', () => {
  const ann = { congNum: [80, null, null, undefined], cong: ['low', 'heavy', 'unknown', undefined] };
  assert.equal(segmentCongestion(ann, 0), 80);
  assert.equal(segmentCongestion(ann, 1), 72);
  assert.equal(segmentCongestion(ann, 2), null);
  assert.equal(segmentCongestion(ann, 3), null);
});

test('congestion ahead is length-weighted over the window', () => {
  const cum = [0, 100, 400, 1000];
  const ann = { cum, congNum: [0, 100, 0] };
  // window [-60, 400]: 100 m at 0, 300 m at 100 → 75
  assert.equal(congestionAhead(ann, 0, 400, 60), 75);
  // window [440, 840]: all in the third segment
  assert.equal(congestionAhead(ann, 500), 0);
});

test('congestion ahead is null when most of the road has no data', () => {
  const ann = { cum: cumOf(10, 100), congNum: [50, ...Array(9).fill(null)] };
  assert.equal(congestionAhead(ann, 500), null);
});

test('more congestion → more cars, closer together, following closer, moving slower', () => {
  let prev = null;
  for (const c of [0, 15, 30, 45, 60, 75, 90, 100]) {
    const d = densityFor({ congestion: c, lanes: 2, maxCars: 100 });
    if (prev) {
      assert.ok(d.count >= prev.count, `count at ${c}`);
      assert.ok(d.spacing < prev.spacing, `spacing at ${c}`);
      assert.ok(d.gap <= prev.gap, `gap at ${c}`);
      assert.ok(d.speed <= prev.speed, `speed at ${c}`);
    }
    prev = d;
  }
  const free = densityFor({ congestion: 0, lanes: 2, maxCars: 100 }), jam = densityFor({ congestion: 100, lanes: 2, maxCars: 100 });
  assert.ok(jam.count >= 4 * free.count, `a jam is far busier (${free.count} → ${jam.count})`);
  assert.ok(Math.abs(free.spacing - DENSITY.freeSpacing) < 1e-6 && Math.abs(jam.spacing - DENSITY.jamSpacing) < 1e-6);
  assert.ok(free.speed > 0.95 && jam.speed < 0.25);
});

test('car count respects the quality cap, a minimum, and lane count', () => {
  assert.equal(densityFor({ congestion: 100, lanes: 4, maxCars: 6 }).count, 6);
  assert.equal(densityFor({ congestion: 0, lanes: 1, maxCars: 16 }).count, Math.max(DENSITY.minCars, Math.round(DENSITY.window / DENSITY.freeSpacing)));
  const one = densityFor({ congestion: 50, lanes: 1, maxCars: 100 }).count, three = densityFor({ congestion: 50, lanes: 3, maxCars: 100 }).count;
  assert.ok(three > 2 * one, 'three lanes hold about three times the cars');
});

test('unknown congestion falls back to light traffic', () => {
  const d = densityFor({ congestion: null, lanes: 2, maxCars: 16 });
  assert.equal(d.congestion, DENSITY.unknown);
  assert.equal(levelName(null), 'unknown');
  assert.equal(levelName(d.congestion), 'light');
  assert.deepEqual([10, 45, 70, 95].map(levelName), ['light', 'moderate', 'heavy', 'severe']);
});

test('flow profile: free roads run near the limit, jams crawl, always within bounds', () => {
  const n = 40, limits = Array(n).fill(13.4);
  const free = flowProfile({ cum: cumOf(n), limits, congNum: Array(n).fill(5) });
  const jam = flowProfile({ cum: cumOf(n), limits, congNum: Array(n).fill(95) });
  for (const k of free) assert.ok(k > 0.95 && k <= 1.05);
  for (const k of jam) assert.ok(k >= 0.15 && k < 0.3);
});

test('flow profile: Mapbox speed only fine-tunes a known congestion level', () => {
  const n = 20, limits = Array(n).fill(13.4);
  // Light traffic but a slow average speed (it includes waiting at lights): stays brisk.
  const k = flowProfile({ cum: cumOf(n), limits, congNum: Array(n).fill(10), speed: Array(n).fill(4) });
  for (const v of k) assert.ok(v >= speedForCongestion(10) - 0.15 - 1e-6, `light traffic stays near the limit (${v})`);
  // No congestion level: the speed alone decides.
  const s = flowProfile({ cum: cumOf(n), limits, speed: Array(n).fill(13.4 * 0.49) });
  for (const v of s) assert.ok(Math.abs(v - 0.7) < 0.01, `sqrt(0.49) = 0.7, got ${v}`);
});

test('flow profile: a jam starting mid-route is blended in over the next ~100 m', () => {
  const n = 40, limits = Array(n).fill(13.4);
  const congNum = Array.from({ length: n }, (_, i) => (i < 20 ? 5 : 95));
  const k = flowProfile({ cum: cumOf(n), limits, congNum });
  assert.ok(k[10] > 0.95 && k[30] < 0.3, 'free before, jammed after');
  assert.ok(k[19] < k[10] && k[19] > k[30], 'in between at the boundary');
  for (let i = 1; i < n; i++) assert.ok(k[i] <= k[i - 1] + 1e-6, 'never speeds up into the jam');
});
