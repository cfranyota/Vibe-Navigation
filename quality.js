// Graphics quality presets, and an automatic choice that watches the frame rate and the
// battery so long drives stay smooth and cool. Pure logic (no DOM): the app feeds it frame
// times and battery readings.

/**
 *   cars        most traffic cars on screen at once
 *   scenery     share of bushes, grass tufts and trees kept (0…1)
 *   fps         frame-rate cap (lower = less heat and battery)
 *   pixelRatio  render resolution cap (device pixels per CSS pixel; applies at start-up)
 *   particles   falling rain / snow
 *   reflections headlight and tail-light reflections on wet roads
 */
export const QUALITY = {
  low: { cars: 6, scenery: 0.4, fps: 30, pixelRatio: 1, particles: false, reflections: false },
  medium: { cars: 11, scenery: 0.7, fps: 45, pixelRatio: 1.5, particles: true, reflections: true },
  high: { cars: 16, scenery: 1, fps: 60, pixelRatio: 2, particles: true, reflections: true },
};
export const QUALITY_ORDER = ['low', 'medium', 'high'];
export const MAX_CARS = QUALITY.high.cars;

/**
 * Picks low / medium / high by itself. Every WINDOW seconds it looks at the median frame
 * time (so a burst of map tiles loading doesn't count) against what the current level's
 * frame-rate cap needs: three slow windows in a row step down (also what happens when the
 * phone heats up and throttles), and a long run of fast frames steps back up. On battery
 * below 20% it stays on low. hold(s) pauses judging, e.g. while a route is being set up.
 */
export class AutoQuality {
  constructor(level = 'medium', { window = 6, upAfter = 30, warmup = 10 } = {}) {
    this.level = level;
    this.window = window;
    this.upAfter = upAfter;
    this.t = 0; this.times = [];
    this.slow = 0;
    this.sinceChange = 0;
    this.holdT = warmup;
    this.lowBattery = false;
  }

  hold(sec) { this.holdT = Math.max(this.holdT, sec); this.t = 0; this.times = []; }

  setBattery(level, charging) {
    this.lowBattery = !charging && level < 0.2;
    if (this.lowBattery && this.level !== 'low') return this.change('low');
    return null;
  }

  /** Feed one frame's real duration (seconds). Returns a new level when it changes, else null. */
  sample(dt) {
    if (!(dt > 0) || dt > 0.5) return null;      // skip pauses (app in the background)
    if (this.holdT > 0) { this.holdT -= dt; return null; }
    this.t += dt; this.times.push(dt);
    this.sinceChange += dt;
    if (this.t < this.window) return null;
    const sorted = this.times.sort((a, b) => a - b);
    const med = sorted[sorted.length >> 1];
    this.t = 0; this.times = [];
    const budget = 1 / QUALITY[this.level].fps;
    const i = QUALITY_ORDER.indexOf(this.level);
    if (med > budget * 1.3) {
      if (++this.slow >= 3 && i > 0) return this.change(QUALITY_ORDER[i - 1]);
      return null;
    }
    this.slow = 0;
    const next = QUALITY_ORDER[i + 1];
    if (next && !this.lowBattery && this.sinceChange > this.upAfter && med < (1 / QUALITY[next].fps) * 1.15) return this.change(next);
    return null;
  }

  change(level) {
    this.level = level;
    this.slow = 0;
    this.sinceChange = 0;
    this.hold(3);
    return level;
  }
}
