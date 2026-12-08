// Lane model built from Directions data (lanes.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLanes, laneArrows, trafficControls, medianRuns, LANE, ONCOMING_LANE, LANE_W } from '../lanes.js';
import { straightRoute, legsWith } from './helpers.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const at = (d) => ({ d });   // a straight-ahead step (no lane plan change)
const every = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('two-way street: one lane each way, ours right of the centre line, oncoming left', () => {
  const route = straightRoute(600);
  const legs = legsWith(every(6, (i) => ({ d: 50 + i * 100, cls: 'street', lanes: [['left', 'straight'], ['straight', 'right']] })));
  const L = buildLanes(route, legs, [at(0)]);
  for (const d of [100, 300, 500]) {
    assert.equal(L.count(d), 1, 'a two-way street keeps one lane each way');
    assert.equal(L.oneway(d), false);
    near(L.off(1, 0, d), LANE, 0.05, 'our lane');
    near(L.off(-1, 0, d), -ONCOMING_LANE, 0.05, 'oncoming lane');
    const [left, right] = L.edges(d);
    assert.ok(left < L.off(-1, 0, d) - 1.5 && right > L.off(1, 0, d) + 1.5, 'both lanes sit inside the paved edges');
  }
});

test('one-way road: lanes side by side, lane 0 rightmost, centred on the route line', () => {
  const route = straightRoute(800);
  const legs = legsWith(every(8, (i) => ({ d: 50 + i * 100, cls: 'primary', oneway: true, lanes: [['left'], ['straight'], ['straight']] })));
  const L = buildLanes(route, legs, [at(0)]);
  const d = 400;
  assert.equal(L.count(d), 3);
  assert.equal(L.oneway(d), true);
  const offs = [0, 1, 2].map((r) => L.off(1, r, d));
  assert.ok(offs[0] > offs[1] && offs[1] > offs[2], `rightmost first: ${offs}`);
  near(offs[0] - offs[1], LANE_W, 0.05, 'lane width');
  near(offs[0] + offs[1] + offs[2], 0, 0.05, 'centred');
  const [left, right] = L.edges(d);
  near(right - left, 3 * LANE_W, 0.05, 'paved width is three lanes');
  assert.ok(L.twoWay(300, 500) === false, 'nothing comes the other way');
});

test('lane plan moves our car to the left lane before a left turn, and back right at the end', () => {
  const route = straightRoute(1000);
  const legs = legsWith(every(10, (i) => ({ d: 50 + i * 100, cls: 'primary', oneway: true, lanes: [['left'], ['straight'], ['straight']] })));
  const L = buildLanes(route, legs, [at(0), { d: 600, type: 'turn', mod: 'left' }]);
  // The plan blends lane changes over ~60 m, so check well inside the stretch before the turn.
  near(L.ego(540), L.off(1, 2, 540), 0.3, 'in the left lane on the approach to the turn');
  near(L.ego(300), L.off(1, 1, 300), 0.3, 'middle lane on a three-lane road before that');
  near(L.ego(985), L.off(1, 0, 985), 0.6, 'pulled over right for the destination');
  assert.equal(L.need(560), 2, 'traffic following the route must use the left lane there');
});

test('turn arrows map Directions lanes onto ours from the right', () => {
  const route = straightRoute(800);
  const lanes = [['left'], ['straight'], ['straight', 'right']];
  const legs = legsWith(every(8, (i) => ({ d: 50 + i * 100, cls: 'primary', oneway: true, lanes })));
  const L = buildLanes(route, legs, [at(0)]);
  const A = laneArrows(route, legs, L);
  const a = A.find((x) => Math.abs(x.d - 450) < 1);
  assert.ok(a, 'an arrow set at the junction');
  const byLane = Object.fromEntries(a.lanes.map((l) => [l.r, l.ind.sort().join('+')]));
  assert.deepEqual(byLane, { 0: 'right+straight', 1: 'straight', 2: 'left' });
});

test('a left-turn pocket folds into the single lane of a two-way street', () => {
  const route = straightRoute(400);
  const legs = legsWith(every(4, (i) => ({ d: 50 + i * 100, cls: 'street', lanes: [['left'], ['straight', 'right']] })));
  const L = buildLanes(route, legs, [at(0)]);
  const a = laneArrows(route, legs, L).find((x) => Math.abs(x.d - 250) < 1);
  assert.equal(a.lanes.length, 1);
  assert.deepEqual(a.lanes[0].ind.sort(), ['left', 'right', 'straight']);
});

test('junctions a few metres apart share one set of arrows', () => {
  const route = straightRoute(400);
  const legs = legsWith([{ d: 100, lanes: [['straight']] }, { d: 200, lanes: [['straight']] }, { d: 212, lanes: [['straight']] }]);
  const L = buildLanes(route, legs, [at(0)]);
  assert.deepEqual(laneArrows(route, legs, L).map((a) => Math.round(a.d)), [100, 200]);
});

test('stop signs, yield signs and grade crossings come out in order; tram tracks at junctions do not', () => {
  const route = straightRoute(900);
  const legs = legsWith([
    { d: 100, stop: true },
    { d: 300, yield: true },
    { d: 500, rail: true, bearings: [90, 270] },          // mid-block: a real grade crossing
    { d: 700 },                                            // a junction…
    { d: 710, rail: true, bearings: [90, 270] },          // …with tracks through it (cable car)
  ]);
  assert.deepEqual(trafficControls(route, legs).map((c) => [Math.round(c.d), c.kind]), [[100, 'stop'], [300, 'yield'], [500, 'rail']]);
});

test('medians: the gap between our carriageway and the opposite one', () => {
  const left = () => -5.4;                                // our left edge (3 lanes, one-way)
  const samples = [];
  for (let d = 0; d <= 200; d += 8) samples.push({ d, off: -12, half: 3.75 });   // other half 12 m left
  const runs = medianRuns(samples, left);
  assert.equal(runs.length, 1);
  near(runs[0].w, 12 - 3.75 - 5.4, 1e-6, 'median width');
  assert.ok(runs[0].a <= 0 && runs[0].b >= 200);
});

test('medians: ignores the right side, roads too far away, touching roads and short stretches', () => {
  const left = () => -5.4;
  const s = (d, off, half = 3.75) => ({ d, off, half });
  assert.deepEqual(medianRuns([s(0, 12), s(8, 12), s(16, 12), s(24, 12)], left), [], 'right side');
  assert.deepEqual(medianRuns([0, 8, 16, 24, 32].map((d) => s(d, -40)), left), [], 'too far for a median');
  assert.deepEqual(medianRuns([0, 8, 16, 24, 32].map((d) => s(d, -9.3)), left), [], 'no gap between the halves');
  assert.deepEqual(medianRuns([s(100, -12)], left), [], 'one sample is not a median');
});
