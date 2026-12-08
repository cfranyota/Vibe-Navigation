// Weather where you are, for the map's ambience: rain or snow falling, wet roads, fog.
// Live weather comes from Open-Meteo (free, no key, https://open-meteo.com). Only the
// car's position rounded to ~1 km is sent, once every 10 minutes. Settings can switch it
// off or force a look.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const REFRESH_MS = 10 * 60 * 1000;
const WET_AFTER_MS = 40 * 60 * 1000;   // roads stay wet a while after rain stops

/**
 * Turn Open-Meteo's `current` block (WMO weather code, precipitation mm/h, snowfall cm/h)
 * into { kind: 'clear' | 'rain' | 'snow' | 'fog', intensity: 0…1, wet }.
 */
export function classify(cur) {
  const code = cur?.weather_code ?? 0;
  const precip = cur?.precipitation ?? 0;
  const snow = cur?.snowfall ?? 0;
  if ([71, 73, 75, 77, 85, 86].includes(code) || snow > 0.05) {
    return { kind: 'snow', intensity: clamp(Math.max(snow / 2, code === 75 || code === 86 ? 0.9 : code === 73 ? 0.6 : 0.35), 0.2, 1), wet: true };
  }
  const drizzle = code >= 51 && code <= 57, rain = (code >= 61 && code <= 67) || (code >= 80 && code <= 82), storm = code >= 95;
  if (drizzle || rain || storm || precip > 0.05) {
    const byCode = storm ? 1 : code === 65 || code === 82 ? 0.9 : code === 63 || code === 81 ? 0.6 : drizzle ? 0.2 : 0.4;
    return { kind: 'rain', intensity: clamp(Math.max(byCode, precip / 6), 0.15, 1), wet: true };
  }
  if (code === 45 || code === 48) return { kind: 'fog', intensity: 0.6, wet: false };
  return { kind: 'clear', intensity: 0, wet: false };
}

/** What a manual setting looks like. */
export const FORCED = {
  clear: { kind: 'clear', intensity: 0, wet: false },
  rain: { kind: 'rain', intensity: 0.6, wet: true },
  snow: { kind: 'snow', intensity: 0.6, wet: true },
};

export class Weather {
  constructor(onChange) {
    this.onChange = onChange;
    this.live = FORCED.clear;
    this.lastFetch = 0;
    this.lastWet = 0;
    this.busy = false;
  }

  /** Call now and then with the car's [lon, lat]; fetches when due. */
  async update(ll, enabled) {
    if (!enabled || this.busy || Date.now() - this.lastFetch < REFRESH_MS || !ll) return;
    this.busy = true;
    this.lastFetch = Date.now();
    try {
      const q = `latitude=${ll[1].toFixed(2)}&longitude=${ll[0].toFixed(2)}&current=weather_code,precipitation,snowfall`;
      const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
      if (!res.ok) throw new Error(res.status);
      const w = classify((await res.json()).current);
      if (w.wet) this.lastWet = Date.now();
      else if (Date.now() - this.lastWet < WET_AFTER_MS) w.wet = true;
      const changed = w.kind !== this.live.kind || Math.abs(w.intensity - this.live.intensity) > 0.05 || w.wet !== this.live.wet;
      this.live = w;
      if (changed) this.onChange(w);
    } catch (e) {
      console.warn('Weather unavailable:', e);
      this.lastFetch = Date.now() - REFRESH_MS + 60_000;   // try again in a minute
    } finally {
      this.busy = false;
    }
  }
}
