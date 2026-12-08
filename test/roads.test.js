// Road geometry (roads.js): what gets painted where, in metres.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roadFeatures, arrowShape, roadWidth, roadside, SIGN_STOP } from '../roads.js';
import { buildLanes, laneArrows, trafficControls } from '../lanes.js';
import { straightRoute, legsWith } from './helpers.js';

// The app's roadModel for a straight route heading east, with output coordinates left in
// metres (ll is the identity) so the tests can measure them: x = route distance, y = −offset
// (the route heads east, so "right of the route" is south, negative y).
function model({ len = 600, cls = 'primary', oneway = true, lanes = [['left'], ['straight'], ['straight']], extra = {} } = {}) {
  const route = straightRoute(len);
  const legs = legsWith(Array.from({ length: Math.floor(len / 100) }, (_, i) => ({ d: 50 + i * 100, cls, oneway, lanes, ...(extra[i] || {}) })));
  const L = buildLanes(route, legs, [{ d: 0 }]);
  const R = {
    length: len, xy: (d, off) => [d, -off], ll: (p) => p, curv: () => 0,
    edges: L.edges, twoWay: L.twoWayW, cls: L.cls, lane: (dir, r, d) => L.off(dir, r, d), count: L.count,
    gaps: [], signals: [], stopAt: 10.6, signStop: SIGN_STOP,
    arrows: laneArrows(route, legs, L), controls: trafficControls(route, legs), medians: [],
  };
  return { R, L, route, legs };
}
const coords = (f) => (f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates);
const bbox = (f) => {
  const c = coords(f);
  return { x0: Math.min(...c.map((p) => p[0])), x1: Math.max(...c.map((p) => p[0])), y0: Math.min(...c.map((p) => p[1])), y1: Math.max(...c.map((p) => p[1])) };
};

test('asphalt covers every lane, and nothing is drawn beyond the sidewalks', () => {
  const { R } = model();
  const fc = roadFeatures(R, 0, 600);
  const asphalt = fc.features.filter((f) => f.properties.k === 'asphalt');
  assert.ok(asphalt.length >= 7, 'asphalt in pieces of at most 80 m');
  const [left, right] = R.edges(300);
  for (const f of asphalt) {
    const b = bbox(f);
    assert.ok(b.y0 <= -right + 1e-6 && b.y1 >= -left - 1e-6, 'asphalt spans edge to edge');
  }
  const limit = Math.max(-left, right) + 0.2 + 2.2 + 0.01;   // curb + sidewalk
  for (const f of fc.features) for (const [, y] of coords(f)) assert.ok(Math.abs(y) <= limit, `feature ${f.properties.k} at y=${y}`);
});

test('dashed lane lines sit halfway between neighbouring lanes', () => {
  const { R } = model();
  const dashes = roadFeatures(R, 100, 400).features.filter((f) => f.properties.k === 'dash');
  const ys = [...new Set(dashes.map((f) => +(-coords(f)[0][1]).toFixed(2)))].sort((a, b) => a - b);
  const mid = (a, b) => +((R.lane(1, a, 200) + R.lane(1, b, 200)) / 2).toFixed(2);
  assert.deepEqual(ys, [mid(1, 2), mid(0, 1)].sort((a, b) => a - b), 'two dashed lines for three lanes');
});

test('two-way roads get a double yellow centre line; one-way roads do not', () => {
  const two = roadFeatures(model({ cls: 'secondary', oneway: false, lanes: [['straight']] }).R, 0, 400).features;
  const one = roadFeatures(model().R, 0, 400).features;
  const centre = (fs) => fs.filter((f) => f.properties.k === 'line' && f.properties.c === 'y' && Math.abs(coords(f)[0][1]) < 0.5);
  assert.equal(centre(two).length, 2, 'double yellow');
  assert.equal(centre(one).length, 0);
});

test('a stop line spans our lanes just before a stop sign', () => {
  const { R } = model({ extra: { 3: { stop: true } } });     // the junction at 350 m
  const paint = roadFeatures(R, 200, 500).features.filter((f) => f.properties.k === 'paint').map(bbox);
  const line = paint.find((b) => b.x1 - b.x0 < 0.6 && b.y1 - b.y0 > 8);
  assert.ok(line, 'a thin bar across the road');
  assert.ok(Math.abs(line.x1 - (350 - SIGN_STOP)) < 0.05, `at ${line.x1}`);
  const [left, right] = R.edges(350);
  assert.ok(line.y0 >= -right - 1e-6 && line.y1 <= -left + 1e-6, 'inside the road');
});

test('turn arrows sit in their lanes, before the stop line', () => {
  const { R } = model({ lanes: [['left'], ['straight'], ['right']], extra: { 3: { stop: true } } });
  const before = roadFeatures(R, 250, 360).features.filter((f) => f.properties.k === 'paint').map(bbox);
  const stop = 350 - SIGN_STOP;
  // Arrow pieces near the stop line (not the line itself).
  const arrows = before.filter((b) => b.x1 < stop - 0.5 && b.x0 > stop - 12);
  assert.ok(arrows.length >= 6, 'three arrows, several pieces each');
  for (const r of [0, 1, 2]) {
    const off = R.lane(1, r, stop - 5);
    assert.ok(arrows.some((b) => (b.y0 + b.y1) / 2 > -off - 1 && (b.y0 + b.y1) / 2 < -off + 1), `an arrow in lane ${r}`);
  }
  for (const b of arrows) assert.ok(b.x1 <= stop - 2.9 + 1e-6, 'every arrow ends before the stop line');
});

test('arrow shapes fit in a lane and point the right way', () => {
  for (const ind of [['straight'], ['left'], ['right'], ['slight left'], ['sharp right'], ['uturn'], ['straight', 'left'], ['straight', 'right']]) {
    const pts = arrowShape(ind).flat();
    assert.ok(pts.length > 0, `${ind} draws something`);
    for (const [u, v] of pts) {
      assert.ok(u >= -0.2 && u <= 5.2, `${ind}: u=${u} within the 5 m arrow`);
      assert.ok(Math.abs(v) <= 1.55, `${ind}: v=${v} within a 3.3 m city lane`);
    }
    const minV = Math.min(...pts.map((p) => p[1])), maxV = Math.max(...pts.map((p) => p[1]));
    if (ind.some((i) => i.includes('left') || i === 'uturn')) assert.ok(minV < -0.6, `${ind} reaches left`);
    if (ind.some((i) => i.includes('right'))) assert.ok(maxV > 0.6, `${ind} reaches right`);
    if (ind.length === 1 && ind[0] === 'straight') assert.ok(maxV < 0.6 && minV > -0.6, 'straight stays narrow');
  }
  assert.deepEqual(arrowShape(['none']), []);
});

test('a median replaces the left sidewalk where the road is divided', () => {
  const { R } = model();
  R.medians = [{ a: 100, b: 300, w: 3 }];
  const fs = roadFeatures(R, 0, 400).features;
  const med = fs.filter((f) => f.properties.k === 'median').map(bbox);
  assert.ok(med.length >= 1);
  const [left] = R.edges(200);
  for (const b of med) {
    assert.ok(b.x0 >= 100 - 1e-6 && b.x1 <= 300 + 1e-6, 'only along the median');
    assert.ok(Math.abs(b.y1 - (-left + 3 - 0.2)) < 0.05 && Math.abs(b.y0 - (-left + 0.2)) < 0.05, 'between the two curbs');
  }
  const leftWalk = fs.filter((f) => f.properties.k === 'walk').map(bbox).filter((b) => b.y0 > 0);
  assert.ok(leftWalk.every((b) => b.x1 <= 100 + 1 || b.x0 >= 300 - 1), 'no left sidewalk beside the median');
});

test('roadside: trees stand in tree wells on city streets, further out on freeways', () => {
  const city = model().R, fwy = model({ cls: 'motorway', lanes: [['straight'], ['straight'], ['straight']] }).R;
  const c = roadside(city, 200, 1), f = roadside(fwy, 200, 1);
  assert.ok(c.walk && c.tree > c.edge && c.tree < c.edge + 2);
  assert.ok(!f.walk && f.tree >= f.edge + 6);
});

test('city street widths by class', () => {
  assert.equal(roadWidth('motorway', true), 11.5);
  assert.equal(roadWidth('primary', false), 14.5);
  assert.equal(roadWidth('primary', true), 10.5);
  assert.equal(roadWidth('street', false), 9);
  assert.equal(roadWidth('motorway_link', true), 5);
  assert.equal(roadWidth('footway', false), 0);
});
