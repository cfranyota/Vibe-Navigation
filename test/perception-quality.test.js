// openpilot telemetry parsing (perception.js) and automatic graphics quality (quality.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrame, PerceptionFeed, STALE_MS, LOST_MS, streamUrl, streamLabel, ribbonStrip, speedHue, cutPath, GREEN_AT, pathRightAt } from '../perception.js';
import { AutoQuality, QUALITY } from '../quality.js';
import { classify } from '../weather.js';

test('openpilot radarState leads become right-positive leads; inactive ones are dropped', () => {
  const f = parseFrame({
    radarState: {
      leadOne: { dRel: 24.5, yRel: 0.6, vRel: -2, vLead: 11, status: true, modelProb: 0.9 },
      leadTwo: { dRel: 60, yRel: 0, vRel: 0, vLead: 13, status: false, modelProb: 0.4 },
    },
    modelV2: { laneLines: [{ y: [-5.4] }, { y: [-1.8] }, { y: [1.7] }, { y: [5.3] }], laneLineProbs: [0.2, 0.9, 0.95, 0.1] },
    carState: { vEgo: 13 },
  }, 1000);
  assert.equal(f.t, 1000);
  assert.equal(f.vEgo, 13);
  assert.equal(f.leads.length, 1);
  assert.deepEqual(f.leads[0], { id: 'one', dRel: 24.5, side: -0.6, vRel: -2, vLead: 11, prob: 0.9 });
  assert.deepEqual(f.laneLines.map((l) => l.y), [-5.4, -1.8, 1.7, 5.3]);
});

test('a lead without vLead gets one from our speed', () => {
  const f = parseFrame({ radarState: { leadOne: { dRel: 10, yRel: 0, vRel: -3, status: true } }, carState: { vEgo: 10 } });
  assert.equal(f.leads[0].vLead, 7);
});

test('neutral frames pass through; junk is rejected', () => {
  const f = parseFrame({ leads: [{ dRel: 12, side: 0.3, vRel: 1 }, { dRel: -4 }], vEgo: 9 }, 5);
  assert.equal(f.leads.length, 1);
  assert.equal(f.leads[0].side, 0.3);
  assert.equal(parseFrame(null), null);
  assert.equal(parseFrame('nope'), null);
  assert.equal(parseFrame({ something: 1 }), null);
});

test('the feed goes stale and hands back to simulated traffic', () => {
  const statuses = [];
  const feed = new PerceptionFeed({ onStatus: (s) => statuses.push(s) });
  feed.frame = parseFrame({ leads: [{ dRel: 20 }] }, 10_000);
  feed.state = 'live';
  assert.ok(feed.latest(10_000 + STALE_MS - 1));
  // A short gap hands back to simulated traffic without telling the user anything...
  assert.equal(feed.latest(10_000 + STALE_MS + 1), null);
  assert.deepEqual(statuses, []);
  // ...and a fresh frame picks up again.
  feed.frame = parseFrame({ leads: [{ dRel: 20 }] }, 12_000);
  assert.ok(feed.latest(12_100));
  // Only a long silence counts as lost.
  assert.equal(feed.latest(12_000 + LOST_MS + 1), null);
  assert.deepEqual(statuses, ['lost']);
});

test('lane lines and road edges come through as curves ahead', () => {
  const f = parseFrame({ modelV2: {
    laneLines: [{ x: [0, 10, 20, 15, 40], y: [-1.8, -1.7, -1.5, 9, -1.0] }, { y: [1.8] }],
    laneLineProbs: [0.9, 0.4],
    roadEdges: [{ x: [0, 50], y: [-5, -4] }], roadEdgeStds: [0.3],
  } });
  assert.deepEqual(f.laneLines[0].pts, [[0, -1.8], [10, -1.7], [20, -1.5], [40, -1.0]]);   // out-of-order point dropped
  assert.equal(f.laneLines[0].prob, 0.9);
  assert.equal(f.laneLines[1].y, 1.8);            // an older bridge's single value still works
  assert.deepEqual(f.laneLines[1].pts, []);
  assert.deepEqual(f.roadEdges[0], { y: -5, std: 0.3, pts: [[0, -5], [50, -4]] });
});

test('a lane-line ribbon is the right width, either side of the curve', () => {
  const s = ribbonStrip([[0, 2], [10, 2], [20, 2]], 0.2);   // straight ahead, 2 m to the right
  for (let i = 0; i < 3; i++) {
    const [lx, ly, rx, ry] = s.slice(i * 4, i * 4 + 4);
    assert.ok(Math.abs(lx - 1.9) < 1e-6 && Math.abs(rx - 2.1) < 1e-6, `edges at x ${lx}, ${rx}`);
    assert.ok(Math.abs(ly - i * 10) < 1e-6 && Math.abs(ry - i * 10) < 1e-6);
  }
  const c = ribbonStrip([[0, 0], [10, 1], [20, 4]], 0.3);   // a bend: width stays 0.3 across it
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(Math.hypot(c[i * 4 + 2] - c[i * 4], c[i * 4 + 3] - c[i * 4 + 1]) - 0.3) < 1e-6);
});

test('typing just the comma IP gives the bridge stream URL', () => {
  assert.equal(streamUrl('192.168.43.1'), 'http://192.168.43.1:8089/stream');
  assert.equal(streamUrl('  10.0.0.5 '), 'http://10.0.0.5:8089/stream');
  assert.equal(streamUrl('10.0.0.5:9000'), 'http://10.0.0.5:9000/stream');
  assert.equal(streamUrl('http://192.168.43.1:8089/stream'), 'http://192.168.43.1:8089/stream');   // old saved setting
  assert.equal(streamUrl('http://host:80/x'), 'http://host/x');
  assert.equal(streamUrl(''), '');
  assert.equal(streamUrl('not a host!'), '');
  assert.equal(streamLabel('http://192.168.43.1:8089/stream'), '192.168.43.1');
  assert.equal(streamLabel('http://10.0.0.5:9000/stream'), 'http://10.0.0.5:9000/stream');
});

test('auto quality: ignores the warm-up and short spikes, steps down on sustained slow frames', () => {
  const q = new AutoQuality('high', { window: 1, warmup: 2 });
  const run = (sec, dt) => { let out = null; for (let t = 0; t < sec; t += dt) out = q.sample(dt) ?? out; return out; };
  assert.equal(run(2, 0.1), null, 'warm-up frames are not judged');
  // Mostly fast frames with a burst of slow ones (tiles loading): the median stays fast.
  for (let i = 0; i < 5; i++) { for (let k = 0; k < 40; k++) q.sample(0.016); for (let k = 0; k < 10; k++) q.sample(0.05); }
  assert.equal(q.level, 'high');
  assert.equal(run(3.5, 0.04), 'medium', 'three slow windows step down');
});

test('auto quality: steps back up after a long run of fast frames, not on low battery', () => {
  const q = new AutoQuality('low', { window: 1, warmup: 0, upAfter: 5 });
  let changed = null;
  for (let t = 0; t < 7; t += 0.016) changed = q.sample(0.016) ?? changed;
  assert.equal(changed, 'medium');
  const b = new AutoQuality('high', { warmup: 0 });
  assert.equal(b.setBattery(0.15, false), 'low');
  for (let t = 0; t < 120; t += 0.016) b.sample(0.016);
  assert.equal(b.level, 'low', 'stays low while the battery is low');
  assert.equal(new AutoQuality('high').setBattery(0.15, true), null, 'charging is fine');
});

test('presets get lighter from high to low', () => {
  assert.ok(QUALITY.low.cars < QUALITY.medium.cars && QUALITY.medium.cars < QUALITY.high.cars);
  assert.ok(QUALITY.low.fps < QUALITY.high.fps && QUALITY.low.pixelRatio < QUALITY.high.pixelRatio);
  assert.equal(QUALITY.low.particles, false);
});

test('weather codes → rain, snow, fog or clear', () => {
  assert.equal(classify({ weather_code: 0 }).kind, 'clear');
  assert.equal(classify({ weather_code: 63, precipitation: 2 }).kind, 'rain');
  assert.ok(classify({ weather_code: 65 }).intensity > classify({ weather_code: 51 }).intensity, 'heavy rain over drizzle');
  assert.equal(classify({ weather_code: 73 }).kind, 'snow');
  assert.equal(classify({ weather_code: 45 }).kind, 'fog');
  assert.equal(classify({ weather_code: 2, precipitation: 0.4 }).wet, true, 'falling rain wets the road even under a "cloudy" code');
});

test('engagement and the planned path come through; older bridges leave them unknown', () => {
  const line = (off) => ({ x: [0, 5, 10, 20, 40], y: [off, off, off, off + 0.5, off + 2] });
  const f = parseFrame({ modelV2: { position: line(0.1) }, carControl: { latActive: true, longActive: false }, carState: { vEgo: 5 } });
  assert.equal(f.lat, true);
  assert.equal(f.long, false);
  assert.deepEqual(f.path[0], [0, 0.1]);
  assert.equal(f.path.length, 5);
  const old = parseFrame({ modelV2: { laneLines: [line(-1.8)] }, carState: { vEgo: 5 } });
  assert.equal(old.lat, null);
  assert.equal(old.long, null);
  assert.equal(old.path, null);
});

test('path colour: red when stopped, green from 35 mph', () => {
  assert.equal(speedHue(0), 0);
  assert.equal(speedHue(undefined), 0);
  assert.ok(Math.abs(speedHue(GREEN_AT / 2) - 60) < 1e-9);   // yellow half way
  assert.equal(speedHue(GREEN_AT), 120);
  assert.equal(speedHue(40), 120);                            // ~90 mph stays green
  assert.ok(Math.abs(GREEN_AT - 15.646) < 0.01);              // 35 mph in m/s
});

test('the path is cut to the span asked for, with smooth points in between', () => {
  const pts = [[0, 0], [10, 1], [30, 3], [60, 6]];
  const c = cutPath(pts, 2.5, 21.7);
  assert.deepEqual(c[0], [2.5, 0.25]);
  assert.ok(Math.abs(c[c.length - 1][0] - 21.7) < 1e-9);
  assert.ok(Math.abs(c[c.length - 1][1] - 2.17) < 1e-9);
  for (let i = 1; i < c.length; i++) assert.ok(c[i][0] > c[i - 1][0] && c[i][0] - c[i - 1][0] <= 2.01);
  assert.equal(cutPath(pts, 5, 5), null);
  assert.equal(cutPath([[0, 0]], 1, 5), null);
  // asking past openpilot's last point stops at that point
  assert.deepEqual(cutPath(pts, 50, 90).at(-1), [60, 6]);
});

test('radar cars in the next lanes: right-positive, and measured from the path on curves', () => {
  // path curving right: 2 m right of straight ahead by 30 m out
  const position = { x: [0, 10, 30, 60], y: [0, 0.3, 2, 6] };
  const f = parseFrame({
    modelV2: { position },
    radarTracks: [
      { id: 7, dRel: 28.5, yRel: 3.6, vRel: -1 },   // left of us (left-positive)
      { id: 9, dRel: 28.5, yRel: -5.6, vRel: 0 },   // right of us; 3.6 m right of the bending path
      { id: 3, dRel: -2, yRel: 3 },                 // behind the bumper: dropped
      { dRel: 'x', yRel: 1 },                       // junk: dropped
    ],
  });
  assert.equal(f.sideCars.length, 2);
  const [a, b] = f.sideCars;
  assert.equal(a.id, 7);
  assert.equal(a.side, -3.6);
  assert.ok(Math.abs(a.sidePath - (-3.6 - 2)) < 1e-9);       // path is 2 m right at 30 m
  assert.equal(b.side, 5.6);
  assert.ok(Math.abs(b.sidePath - 3.6) < 1e-9);
  assert.deepEqual(parseFrame({ carState: { vEgo: 3 } }).sideCars, []);
});

test('path offset reads between openpilot points and holds past the ends', () => {
  const pts = [[0, 0], [10, 1], [30, 3]];
  assert.equal(pathRightAt(pts, 5), 0.5);
  assert.equal(pathRightAt(pts, 50), 3);
  assert.equal(pathRightAt(null, 5), 0);
});
