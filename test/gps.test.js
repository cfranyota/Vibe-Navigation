import test from 'node:test';
import assert from 'node:assert/strict';
import { gpsStep, drawEvery, GPS_SNAP } from '../gps.js';

// A drive along a straight road at speed v: GPS fixes once a second, each up to ±3 m off,
// the app drawing at 60 fps. Returns the car's speed over each 100 ms (after it settles) and
// its distance from the truth.
function drive({ v = 13, seconds = 20, method = 'new' } = {}) {
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 6;
  const dt = 1 / 60;
  let d = 0, eased = 0, fix = null, fixAt = 0, last = 0;
  const speeds = [], errs = [];
  for (let i = 1; i <= seconds * 60; i++) {
    const t = i * dt, truth = v * t;
    if (!fix || t - fixAt >= 1) { fix = truth + noise(); fixAt = t; }
    if (method === 'old') {          // the old way: ease quickly toward the latest fix
      eased += (fix - eased) * (1 - Math.exp(-4 * dt));
      d = eased;
    } else {
      const target = fix + v * (t - fixAt);
      d += gpsStep(target - d - v * dt, v, dt);
    }
    if (i % 6 === 0) { if (t > 3) { speeds.push((d - last) / 0.1); errs.push(Math.abs(d - truth)); } last = d; }
  }
  const mean = speeds.reduce((a, b) => a + b, 0) / speeds.length;
  const sd = Math.sqrt(speeds.reduce((a, b) => a + (b - mean) ** 2, 0) / speeds.length);
  return { mean, sd, min: Math.min(...speeds), maxErr: Math.max(...errs) };
}

test('GPS once a second: the car moves evenly instead of lurching and stalling', () => {
  const old = drive({ method: 'old' }), now = drive();
  // the old way surged to ~2× speed then nearly stopped every second
  assert.ok(old.sd > 8 && old.min < 3, `old: sd ${old.sd.toFixed(1)}, min ${old.min.toFixed(1)}`);
  assert.ok(old.maxErr > 10, 'and trailed well behind');
  assert.ok(now.sd < 1, `new speed varies by ${now.sd.toFixed(1)} m/s`);
  assert.ok(now.min > 11, `new never slows below ${now.min.toFixed(1)} m/s at a steady 13 m/s`);
  assert.ok(Math.abs(now.mean - 13) < 0.3);
  assert.ok(now.maxErr < 2, `stays within ${now.maxErr.toFixed(1)} m of the truth`);
});

test('moving, a fix behind the car never makes it roll backwards', () => {
  for (const err of [-0.5, -3, -10, -24]) assert.ok(gpsStep(err, 13, 1 / 60) > 0, `err ${err}`);
});

test('stopped, small GPS wander is ignored; a big jump is followed', () => {
  assert.equal(gpsStep(5, 0, 1 / 60), 0);
  assert.equal(gpsStep(-6, 0, 1 / 60), 0);
  assert.ok(gpsStep(12, 0, 1 / 60) > 0);
  assert.equal(gpsStep(GPS_SNAP + 15, 13, 1 / 60), 13 / 60 + GPS_SNAP + 15);   // far off: jump there
});

test('frames are drawn every whole number of screen refreshes', () => {
  assert.equal(drawEvery(60, 1 / 60), 1);
  assert.equal(drawEvery(45, 1 / 60), 1);   // 45 on a 60 Hz screen would be uneven: draw every refresh
  assert.equal(drawEvery(30, 1 / 60), 2);
  assert.equal(drawEvery(60, 1 / 120), 2);
  assert.equal(drawEvery(45, 1 / 120), 3);
  assert.equal(drawEvery(30, 1 / 120), 4);
});
