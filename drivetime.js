// Drive-time map: how long it takes to drive from where you are to everywhere within 10
// miles right now (Mapbox Isochrone API, live traffic). Bands are coloured from pinkish
// red (0–10 min) through purple to blue (farthest). Shown when zoomed out and not driving.

const RADIUS_M = 16093;                      // 10 miles
const CONTOURS = [[5, 10, 15, 20], [25, 30, 40, 50]];   // minutes; the API takes 4 per request
const REFRESH_MS = 10 * 60e3;                // traffic changes: redo every 10 minutes
const REFRESH_MOVE_M = 1500;                 // …or after moving this far
export const DRIVE_COLORS = [[0, '#ff3a66'], [10, '#ff4f7e'], [20, '#cf5cc8'], [30, '#8f6cf0'], [40, '#5d7dff'], [50, '#2f7bff']];

const DEG = Math.PI / 180;
const empty = () => ({ type: 'FeatureCollection', features: [] });

/** Mapbox layers for the drive-time bands (under the roads), before `before`. */
export function addDriveTimeLayers(map, before) {
  map.addSource('nd-drive', { type: 'geojson', data: empty(), tolerance: 0.6 });
  const color = ['interpolate', ['linear'], ['get', 'm'], ...DRIVE_COLORS.flat()];
  const fade = (a) => ['interpolate', ['linear'], ['zoom'], 9, a, 12.5, a * 0.85, 14.2, a * 0.35, 15.2, 0];
  map.addLayer({
    id: 'nd-drive-fill', type: 'fill', source: 'nd-drive', slot: 'bottom',
    layout: { visibility: 'none' },
    paint: { 'fill-color': color, 'fill-opacity': fade(0.5), 'fill-emissive-strength': 0.7, 'fill-antialias': false },
  }, before);
  map.addLayer({
    id: 'nd-drive-edge', type: 'line', source: 'nd-drive', slot: 'bottom',
    layout: { visibility: 'none', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 14, 1.6], 'line-opacity': fade(0.9), 'line-emissive-strength': 0.9 },
  }, before);
}

export class DriveTime {
  constructor(map, token) {
    this.map = map;
    this.token = token;
    this.at = null;          // [lon, lat] the bands were made for
    this.t = 0;
    this.busy = false;
    this.data = null;
    this.visible = false;
    this.failed = 0;
  }

  /** Call every few seconds: refreshes the bands around `ll` when they're stale. */
  async update(ll, wanted) {
    this.setVisible(wanted && !!this.data);
    if (!wanted || this.busy || !this.token || Date.now() < this.failed) return;
    const moved = this.at ? dist(this.at, ll) : Infinity;
    if (moved < REFRESH_MOVE_M && Date.now() - this.t < REFRESH_MS) return;
    this.busy = true;
    try {
      const sets = await Promise.all(CONTOURS.map((c) => this.fetchContours(ll, c)));
      this.data = bands(sets.flat(), ll);
      this.at = ll.slice();
      this.t = Date.now();
      this.map.getSource('nd-drive')?.setData(this.data);
      this.setVisible(wanted);
    } catch (e) {
      console.warn('Drive-time map:', e.message);
      this.failed = Date.now() + 60e3;                 // try again in a minute
    } finally {
      this.busy = false;
    }
  }

  /** After a style reload the source is new: put the bands back. */
  restore() {
    if (this.data) this.map.getSource('nd-drive')?.setData(this.data);
    const v = this.visible; this.visible = null; this.setVisible(v);
  }

  setVisible(on) {
    if (this.visible === on) return;
    this.visible = on;
    for (const id of ['nd-drive-fill', 'nd-drive-edge']) {
      if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    }
  }

  async fetchContours([lon, lat], minutes) {
    const url = `https://api.mapbox.com/isochrone/v1/mapbox/driving-traffic/${lon.toFixed(5)},${lat.toFixed(5)}` +
      `?contours_minutes=${minutes.join(',')}&polygons=true&denoise=1&generalize=40&access_token=${this.token}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Isochrone ${r.status}`);
    const fc = await r.json();
    return fc.features.map((f) => ({
      m: f.properties.contour,
      polys: f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [],
    }));
  }
}

// Nested isochrones → rings (annuli), each cut to the 10-mile circle so the colours don't
// pile up where bands overlap. Band m covers the minutes between the previous contour and m.
function bands(contours, center) {
  contours.sort((a, b) => a.m - b.m);
  const circle = circleRing(center, RADIUS_M);
  const feats = [];
  let inner = [];                                     // outer rings of the previous contour
  for (const c of contours) {
    const outers = [];
    for (const poly of c.polys) {
      const outer = clipRing(poly[0], circle);
      if (outer.length < 4) continue;
      outers.push(outer);
      const holes = poly.slice(1).map((h) => clipRing(h, circle)).filter((h) => h.length >= 4);
      // The previous contour's area is a hole in this band (only where it lies inside).
      for (const r of inner) if (mostlyInside(r, outer)) holes.push(r);
      // Mapbox tells holes from outlines by winding: outline counter-clockwise, holes clockwise.
      const rings = [wind(outer, true), ...holes.map((h) => wind(h, false))];
      feats.push({ type: 'Feature', properties: { m: c.m }, geometry: { type: 'Polygon', coordinates: rings } });
    }
    inner = outers;
  }
  return { type: 'FeatureCollection', features: feats };
}

function circleRing([lon, lat], r, n = 96) {
  const out = [];
  const kx = 1 / (111320 * Math.cos(lat * DEG)), ky = 1 / 110540;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([lon + Math.cos(a) * r * kx, lat + Math.sin(a) * r * ky]);
  }
  return out;                                         // counter-clockwise, open
}

// Sutherland–Hodgman: clip a ring (any shape) to a convex counter-clockwise polygon.
function clipRing(ring, clip) {
  let out = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring.slice();
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const inside = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0;
    const cross = (p, q) => {
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const t = (ex * (p[1] - a[1]) - ey * (p[0] - a[0])) / (ey * dx - ex * dy);
      return [p[0] + dx * t, p[1] + dy * t];
    };
    const input = out; out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j], q = input[(j + 1) % input.length];
      const pin = inside(p), qin = inside(q);
      if (pin) out.push(p);
      if (pin !== qin) out.push(cross(p, q));
    }
  }
  if (out.length) out.push(out[0]);
  return out;
}

function wind(ring, ccw) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return (a > 0) === ccw ? ring : ring.slice().reverse();      // a > 0: counter-clockwise in lon/lat
}

// Is ring r inside ring outer? Points on the shared 10-mile edge are ambiguous, so take a vote.
function mostlyInside(r, outer) {
  const n = Math.min(15, r.length - 1);
  let yes = 0;
  for (let i = 0; i < n; i++) if (pointInRing(r[Math.floor((i * (r.length - 1)) / n)], outer)) yes++;
  return yes * 2 > n;
}

function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function dist(a, b) {
  const kx = 111320 * Math.cos(a[1] * DEG);
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 110540);
}
