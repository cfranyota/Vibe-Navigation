import * as THREE from 'three';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { buildVehicle, prepareVehicle, loadCustomModel, studioEnvironment, CARS, CAR_COLORS, CAR_BY_ID, DEFAULT_CAR, CarPreview } from './vehicles.js';
import { Scenery, signalPhase, forceGreen, holdSignal } from './scenery.js';
import { addRoadLayers, addCityRoadLayers, roadFeatures, roadEmpty, roadside, roadWidth, SIGN_STOP } from './roads.js';
import { gpsStep, drawEvery, GPS_PULL } from './gps.js';
import { startUpdater, describeUpdate, UPDATES_SUPPORTED } from './updater.js';
import { addDriveTimeLayers, DriveTime } from './drivetime.js';
import { LANE, ONCOMING_LANE, LANE_W, TURNISH, boxBlur, projectNear, buildLanes, laneArrows, trafficControls, medianRuns } from './lanes.js';
import { flowProfile, congestionAhead, densityFor, levelName, LEVEL_VALUE, DENSITY } from './traffic-density.js';
import { PerceptionFeed, streamUrl, streamLabel, ribbonStrip, speedHue, cutPath } from './perception.js';
import { Weather, FORCED } from './weather.js';
import { QUALITY, AutoQuality, MAX_CARS } from './quality.js';
import { OFFLINE_SUPPORTED, OfflineMaps, STATES, statesAt, fmtBytes, offlineStyle } from './offline.js';

// Inside the Android app (Capacitor) these native plugins replace the browser APIs
// that Android's WebView lacks or handles poorly: speech, keep-awake, share, back button.
const NATIVE = Capacitor.isNativePlatform();
// The comma's bridge streams over plain http. A page served over https (the web app) isn't
// allowed to read it, so the comma works only in the Android app or a local http copy.
const COMMA_OK = NATIVE || location.protocol === 'http:';
const Native = NATIVE ? {
  tts: registerPlugin('TextToSpeech'),
  keepAwake: registerPlugin('KeepAwake'),
  share: registerPlugin('Share'),
  app: registerPlugin('App'),
} : {};

/* ───────────────────────── constants ───────────────────────── */
const DEG = Math.PI / 180;
const R_EARTH = 6371008.8;
const MS_TO_MPH = 2.236936;
const DEFAULT_LIMIT = 25 / MS_TO_MPH;
const START = [-122.405769, 37.790547]; // Bush St at Grant Ave, San Francisco (eastbound)
const START_HEADING = 81 * Math.PI / 180;
const TOKEN_KEY = 'nd_mapbox_token';
const RECENT_KEY = 'nd_recent_places';
const PLACES = [
  { name: 'Coit Tower', sub: 'Telegraph Hill', lngLat: [-122.40582, 37.80236] },
  { name: 'Lombard Street', sub: 'Russian Hill', lngLat: [-122.41795, 37.80195] },
  { name: 'Ferry Building', sub: 'The Embarcadero', lngLat: [-122.39367, 37.79552] },
  { name: 'Palace of Fine Arts', sub: 'Marina District', lngLat: [-122.44856, 37.80293] },
];
const LIGHTING = {
  night: { hemi: 1.0, sun: 0.9, rim: 1.0, env: 0.6, lights: true },
  dusk: { hemi: 1.1, sun: 1.5, rim: 0.7, env: 0.85, lights: true },
  dawn: { hemi: 1.1, sun: 1.5, rim: 0.5, env: 0.85, lights: false },
  day: { hemi: 1.5, sun: 2.4, rim: 0.3, env: 1.0, lights: false },
};
const CAM_MODES = {
  chase: { label: 'Chase', pitch: 72, zoom: 20.75, pad: 0.42 },
  high: { label: 'High', pitch: 52, zoom: 18.7, pad: 0.30 },
  orbit: { label: 'Orbit', pitch: 66, zoom: 20.5, pad: 0.16 },
};
const CAM_ORDER = ['chase', 'high', 'orbit'];
const ZOOM_MIN = 9;   // following the car you can zoom out to about 20 miles across
// Traffic is a mix of what's actually on US roads, weighted roughly by how common each is.
// Every time a car comes back into view it's a new model in a new colour.
const TRAFFIC_MIX = [
  ['compact-suv', 8], ['pickup', 8], ['midsize-sedan', 7], ['ev-crossover', 6], ['compact-sedan', 6], ['sport-compact', 6],
  ['fastback-sedan', 5], ['three-row', 5], ['ev-sedan', 4], ['lightbar-sedan', 3], ['wedge-sedan', 3], ['hybrid', 3],
  ['wagon', 3], ['boxy-suv', 3], ['lifted-hatch', 3], ['minivan', 3], ['muscle', 2], ['ev-hatch', 2], ['offroader', 2],
  ['ev-liftback', 1], ['ev-suv', 1], ['ev-truck', 1], ['sports', 0.8], ['supercar', 0.6], ['gt', 0.4],
];
const TRAFFIC_PAINT = [
  ['pearl', 12], ['white', 10], ['black', 20], ['graphite', 13], ['silver', 12], ['cement', 5], ['blue', 9], ['red', 9],
  ['green', 2], ['sand', 3], ['orange', 1],
];
const PAINT_FOR = {
  'ev-truck': [['steel', 12], ['black', 1]],
  supercar: [['red', 7], ['yellow', 3], ['black', 2], ['pearl', 2], ['silver', 1], ['blue', 1]],
  gt: [['red', 4], ['silver', 2], ['black', 2], ['blue', 2], ['pearl', 1]],
  sports: [['red', 4], ['yellow', 1], ['black', 2], ['pearl', 2], ['blue', 2], ['silver', 1], ['orange', 1]],
};
const NPC_COUNT = MAX_CARS;   // pool size; how many are on the road comes from live traffic (traffic-density.js)
const weighted = (list) => {
  let r = Math.random() * list.reduce((t, [, w]) => t + w, 0);
  for (const [k, w] of list) if ((r -= w) <= 0) return k;
  return list[0][0];
};
const EGO_SCALE = 1.06;
const CATEGORIES = [
  { id: 'charging_station', label: 'Charging', icon: 'M13 2L4 14h7l-1 8 9-12h-7z' },
  { id: 'gas_station', label: 'Gas', icon: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 8l3 2v7a1.5 1.5 0 0 0 3 0V9l-3-3' },
  { id: 'food', label: 'Food', icon: 'M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-1.7 0-3 2-3 5s1 4 3 4M17 3v18' },
  { id: 'coffee', label: 'Coffee', icon: 'M4 8h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h2a2 2 0 0 1 0 4h-2M8 3v2M12 3v2' },
  { id: 'parking_lot', label: 'Parking', icon: 'M5 3h14v18H5zM10 17V7h3a3 3 0 0 1 0 6h-3' },
];

/* ───────────────────────── settings ───────────────────────── */
const SETTINGS_KEY = 'nd_settings';
const DEFAULT_SETTINGS = {
  voice: true, units: 'mi', lighting: 'night',
  avoidTolls: false, avoidHighways: false, avoidFerries: false,
  trafficMap: true, trafficCars: true, keepAwake: true, home: null, work: null,
  driveTimeMap: true, // drive-time colours around you when zoomed out (online)
  autoUpdate: true,  // install new builds from GitHub by themselves (Android app)
  mapData: 'auto',   // auto: downloaded maps when there's no internet; or always 'online' / 'offline'
  carModel: DEFAULT_CAR, carColor: 'pearl', customName: '', customFlip: false,
  opLines: true,     // draw openpilot's lane lines and road edges while its stream is live
  terrain: true,     // 3D hills: full-height terrain at street level (online maps)
  quality: 'auto',   // graphics: auto (watches frame rate and battery) | low | medium | high
  weather: 'live',   // live (Open-Meteo, position rounded to ~1 km) | clear | rain | snow
  cardPos: null,     // where the trip card was dragged to: { x, top | bottom } as fractions of the screen; null = bottom centre
  cardHidden: false, // trip card hidden with its eye button
  cardShowPos: null, // where the show button sits while it's hidden: { x, y } fractions
  perceptionUrl: '', // openpilot bridge stream, e.g. http://192.168.43.1:8089/stream (tools/openpilot_bridge.py)
};
const OFFLINE_ONLY_KEY = 'nd_offline_only';
const settings = (() => {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; }
  catch { return { ...DEFAULT_SETTINGS }; }
})();
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
const metric = () => settings.units === 'km';
const speedOut = (ms) => ms * (metric() ? 3.6 : MS_TO_MPH);

/* ───────────────────────── helpers ───────────────────────── */
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const wrapPi = (a) => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
const angDiff = (a, b) => wrapPi(b - a);
const lerpAngle = (a, b, t) => a + angDiff(a, b) * t;
const wrap180 = (d) => ((d + 180) % 360 + 360) % 360 - 180;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

function toXY(ll, ref) {
  const k = DEG * R_EARTH;
  return [(ll[0] - ref[0]) * k * Math.cos(ref[1] * DEG), (ll[1] - ref[1]) * k];
}
function toLL(x, y, ref) {
  const k = DEG * R_EARTH;
  return [ref[0] + x / (k * Math.cos(ref[1] * DEG)), ref[1] + y / k];
}
function polyLen(coords, ref) {
  let s = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = toXY(coords[i - 1], ref), b = toXY(coords[i], ref);
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
}
function fmtDist(m) {
  if (metric()) {
    if (m < 950) return `${m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50} m`;
    const km = m / 1000;
    return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
  }
  const mi = m / 1609.344;
  if (mi < 0.1) {
    const ft = m * 3.28084;
    return `${ft < 100 ? Math.max(10, Math.round(ft / 10) * 10) : Math.round(ft / 50) * 50} ft`;
  }
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
}
const fmtClock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase();
function fmtDur(s) {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr ${m % 60} min`;
}
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ───────────────────────── route geometry ───────────────────────── */
// Path smoothing. Directions geometry is a polyline: every corner is a point and long bends
// are chains of short straight pieces, so a car following it would pivot at corners and
// twitch at every vertex. The drivable path is the polyline resampled every metre and
// blurred: tightly (≈6 m) through sharp turns, which become ~9 m-radius arcs like a real
// corner, and widely (≈18 m) along gentle bends, which become one continuous sweep. Points
// keep their original distance along the route, so speed limits, steps and traffic data
// (all indexed by distance) still line up.
const SMOOTH_STEP = 1;
class Route {
  constructor(coords, { smooth = false } = {}) {
    this.coords = coords;
    this.ref = coords[0];
    this.pts = coords.map((c) => toXY(c, this.ref));
    this.cum = [0];
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1], b = this.pts[i];
      this.cum.push(this.cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.length = this.cum[this.cum.length - 1];
    this.sx = null;
    if (smooth && this.length > 4 && this.pts.length > 2) this.smoothPath();
  }
  rawPointAt(d) {
    d = clamp(d, 0, this.length);
    const i = this.index(d);
    const seg = this.cum[i + 1] - this.cum[i];
    const t = seg > 1e-6 ? (d - this.cum[i]) / seg : 0;
    const a = this.pts[i], b = this.pts[i + 1];
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
  }
  smoothPath() {
    const n = Math.floor(this.length / SMOOTH_STEP) + 2;
    const x = new Float64Array(n), y = new Float64Array(n);
    for (let i = 0; i < n; i++) { const p = this.rawPointAt(Math.min(this.length, i * SMOOTH_STEP)); x[i] = p[0]; y[i] = p[1]; }
    // How sharply the polyline turns around each sample (over ±12 m): sharp → tight blur.
    const hd = (i) => { const a = Math.max(0, i - 3), b = Math.min(n - 1, i + 3); return Math.atan2(x[b] - x[a], y[b] - y[a]); };
    const sharp = new Float32Array(n);
    for (let i = 0; i < n; i++) sharp[i] = Math.abs(angDiff(hd(Math.max(0, i - 9)), hd(Math.min(n - 1, i + 9)))) > 0.42 ? 1 : 0;
    // Widen each sharp zone so the switch between blur widths happens on straight road.
    const w = boxBlur(boxBlur(sharp, 12, 1).map((v) => (v > 0.01 ? 1 : 0)), 10, 2);
    const tightX = boxBlur(x, 6, 3), tightY = boxBlur(y, 6, 3);
    const wideX = boxBlur(x, 17, 3), wideY = boxBlur(y, 17, 3);
    this.sx = new Float64Array(n); this.sy = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      // Hold the very ends in place (the car starts and stops exactly where routed).
      const e = clamp(Math.min(i, n - 1 - i) / 6, 0, 1);
      const k = w[i];
      this.sx[i] = lerp(x[i], lerp(wideX[i], tightX[i], k), e);
      this.sy[i] = lerp(y[i], lerp(wideY[i], tightY[i], k), e);
    }
  }
  index(d) {
    let lo = 0, hi = this.cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cum[mid] <= d) lo = mid; else hi = mid - 1;
    }
    return lo;
  }
  pointAt(d) {
    d = clamp(d, 0, this.length);
    if (this.sx) {
      const f = d / SMOOTH_STEP, i = Math.min(this.sx.length - 2, Math.floor(f)), t = f - i;
      return [lerp(this.sx[i], this.sx[i + 1], t), lerp(this.sy[i], this.sy[i + 1], t)];
    }
    const i = this.index(d);
    const seg = this.cum[i + 1] - this.cum[i];
    const t = seg > 1e-6 ? (d - this.cum[i]) / seg : 0;
    const a = this.pts[i], b = this.pts[i + 1];
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
  }
  // Heading in radians, clockwise from north, averaged over ±span metres.
  headingAt(d, span = 5) {
    const a = this.pointAt(d - span), b = this.pointAt(d + span);
    return Math.atan2(b[0] - a[0], b[1] - a[1]);
  }
  project(p) {
    let best = Infinity, bd = 0;
    for (let i = 0; i < this.pts.length - 1; i++) {
      const a = this.pts[i], b = this.pts[i + 1];
      const vx = b[0] - a[0], vy = b[1] - a[1];
      const L2 = vx * vx + vy * vy;
      const t = L2 > 0 ? clamp(((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2, 0, 1) : 0;
      const qx = a[0] + vx * t - p[0], qy = a[1] + vy * t - p[1];
      const d2 = qx * qx + qy * qy;
      if (d2 < best) { best = d2; bd = this.cum[i] + t * Math.sqrt(L2); }
    }
    return { d: bd, dist: Math.sqrt(best) };
  }
}

function placeOnRoute(route, d, side) {
  const p = route.pointAt(d);
  const h = route.headingAt(d, 4.5);
  return { ll: toLL(p[0] + Math.cos(h) * side, p[1] - Math.sin(h) * side, route.ref), h };
}

// Comfortable cornering speed from the heading change across ~12 m of road.
function curveLimit(route, d) {
  const turn = Math.abs(angDiff(route.headingAt(d - 6, 3), route.headingAt(d + 6, 3)));
  return turn < 0.02 ? Infinity : clamp(Math.sqrt((2.4 * 12) / turn), 3.2, 40);
}

// Fastest speed now that still lets us brake for every curve/limit in the next 70 m.
function plannedSpeed(t, d, dir, mul = 1) {
  const r = t.route;
  let v = Math.min(t.limitAt(d) * mul, curveLimit(r, d));
  for (let a = 5; a <= 70; a += 5) {
    const dd = d + a * dir;
    if (dd <= 0 || dd >= r.length) break;
    const vc = Math.min(t.limitAt(dd) * mul, curveLimit(r, dd));
    v = Math.min(v, Math.sqrt(vc * vc + 2 * 2.0 * a));
  }
  return v;
}

function approach(v, target, dt, acc = 2.2, dec = 3.6) {
  return v < target ? Math.min(target, v + acc * dt) : Math.max(target, v - dec * dt);
}

/* ───────────────────────── state ───────────────────────── */
let TOKEN = null;
let map = null;
let trip = null;
let preset = settings.lighting === 'auto' ? autoPreset(START) : settings.lighting;
let driveMode = 'sim';     // 'sim' | 'gps'
let playing = true;
let simMul = 1;
let traffic = settings.trafficCars;
let popup = null;
let gpsWatch = null, gpsFix = null, gpsPos = null, lastReroute = 0;
let editingDest = false;

const car = { ll: START.slice(), heading: START_HEADING, v: 0, d: 0, dir: 1, commit: -1, steer: 0, braking: true, odo: 0 };
const cam = {
  mode: 'chase', prevMode: 'chase', dragging: false,
  orbit: 0, tOrbit: 0, follow: 0,
  pitch: 72, tPitch: 72, zoom: 20.75, tZoom: 20.75, pad: 0.42, tPad: 0.42,
};
const vehicles = { ego: null, npcs: [] };
let scenery = null;
let driveTime = null;  // drive-time colour bands (drivetime.js), online only
let sceneClock = 0;   // seconds; drives the traffic-light cycle (runs with the simulation)

// Graphics quality (quality.js): a fixed preset, or picked by itself from frame rate and battery.
const autoQuality = new AutoQuality('medium');
const qualityLevel = () => (settings.quality === 'auto' ? autoQuality.level : settings.quality);
const Q = () => QUALITY[qualityLevel()] || QUALITY.medium;

// How busy traffic is around the car right now (traffic-density.js), refreshed every 2 s.
const flow = { congestion: null, level: 'unknown', source: 'none', count: 6, spacing: 60, gap: 9, oncoming: 2 };

// Real perception (perception.js): openpilot's view when a comma device is streaming.
// Simulated traffic fills in everything it doesn't cover, and all of it when it's off.
const feed = new PerceptionFeed({ onStatus: perceptionStatus });
let weather = null;      // weather.js, set at boot
let weatherNow = FORCED.clear;

/* ───────────────────────── 3D vehicle layer (three.js) ───────────────────────── */
const vehicleLayer = {
  id: 'nd-vehicles',
  type: 'custom',
  renderingMode: '3d',
  onAdd(m, gl) {
    if (this.scene) return;   // re-added after a map style switch: keep the same scene and cars
    this.scene = new THREE.Scene();
    this.camera = new THREE.Camera();
    this.hemi = new THREE.HemisphereLight(0xc4d6ff, 0x1a1c22, 1);
    this.hemi.position.set(0, 0, 1);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.position.set(-30, -40, 80);
    this.rim = new THREE.DirectionalLight(0x6fa0ff, 1);
    this.rim.position.set(40, 60, 25);
    this.scene.add(this.hemi, this.sun, this.rim);

    this.renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;

    vehicles.ego = makeEgo();
    this.scene.add(vehicles.ego.object);
    for (let i = 0; i < NPC_COUNT; i++) {
      vehicles.npcs.push({
        car: null, model: null, color: null, dir: 1, lane: 0, from: 0, lc: 1, pending: null, blink: null,
        d: 0, v: 0, k: 1, life: 0, visible: false, ll: [0, 0], h: 0, braking: false,
      });
    }
    setTimeout(buildTrafficCars, 200);   // one car per tick, so start-up stays smooth
    scenery = new Scenery();
    this.scene.add(scenery.object);
    if (trip?.road) {
      trip.signals = scenery.setRoute(trip.route, trip.raw.legs, projectNear, (d, side) => roadside(trip.road, d, side));
      trip.road.signals = trip.signals.map((s) => s.d);
      scenery.setSigns(signList());
      updateRoads(true);
    }
    scenery.setDetail(Q().scenery);
    this.M = new THREE.Matrix4(); this.L = new THREE.Matrix4(); this.T = new THREE.Matrix4();
    this.A = new THREE.Matrix3(); this.c = new THREE.Vector3(); this.S = new THREE.Vector3();
    applyLighting();
  },
  render(gl, matrix) {
    const r = this.renderer;
    if (!this.envReady) {
      r.resetState();
      this.scene.environment = studioEnvironment(r);
      this.envReady = true;
    }

    // Local frame: origin at the ego car on the ground (terrain height), metres,
    // x east / y north / z up.
    const zE = groundAt(car.ll, this.lastZ ?? 0);
    this.lastZ = zE;
    const o = mapboxgl.MercatorCoordinate.fromLngLat(car.ll, zE);
    const s = o.meterInMercatorCoordinateUnits();
    seat(vehicles.ego, car.ll, car.heading, o, s, zE);
    if (opLines) {
      // openpilot's lines are in the car's own frame as it was when they came in (10 times a
      // second). Pin them to that spot so they stay put on the road while the car drives on,
      // instead of riding along and jumping back with each update.
      if (!opPose || Math.hypot(...toXY(opPose.ll, car.ll)) > 30) opPose = { ll: car.ll.slice(), h: car.heading, z: zE };
      const [x, y] = toXY(opPose.ll, car.ll);
      opLines.group.position.set(x, y, (opPose.z ?? zE) - zE);   // heights were measured from the ground there
      opLines.group.rotation.set(0, 0, -opPose.h);
    }
    scenery.update(car.ll, o, s, sceneClock, zE);
    for (const n of vehicles.npcs) {
      if (!n.car) continue;
      n.car.object.visible = n.visible && !!trip;
      if (n.car.object.visible) seat(n.car, n.ll, n.h, o, s, zE);
    }
    for (const t of tracked) {
      t.car.object.visible = t.visible;
      if (t.visible) seat(t.car, t.ll, t.h, o, s, zE);
    }

    // Split Mapbox's model-view-projection into a camera position + projection so
    // three.js lighting/reflections see the real eye position.
    const M = this.M.fromArray(matrix).multiply(this.L.makeTranslation(o.x, o.y, o.z).scale(this.S.set(s, -s, s)));
    const e = M.elements;
    this.A.set(e[0], e[4], e[8], e[1], e[5], e[9], e[3], e[7], e[11]).invert();
    const c = this.c.set(-e[12], -e[13], -e[15]).applyMatrix3(this.A);
    this.camera.position.copy(c);
    this.camera.projectionMatrix.copy(M).multiply(this.T.makeTranslation(c.x, c.y, c.z));
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();

    r.resetState();
    r.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    r.render(this.scene, this.camera);
  },
};

/* ───────────────────────── hills (3D terrain) ───────────────────────── */
// Mapbox Standard ships terrain but fades it out above zoom 13.7, so streets are flat.
// With "3D hills" on, the app sets full-height terrain at every zoom (online maps only:
// downloaded maps have no elevation data), and everything the app draws in 3D is seated
// on it: cars sit on the road and tilt with the slope, trees, signals and signs stand on
// the ground. Flat map layers (roads, markings, the route line) drape over it by themselves.
const STANDARD_TERRAIN = ['interpolate', ['linear'], ['zoom'], 6, 0, 7, 1, 12, 1, 13.7, 0];
let terrainOn = false;
function applyTerrain() {
  terrainOn = false;
  if (!map || mapMode !== 'online' || !map.getSource('nd-dem')) { scenery?.setElevation(null); return; }
  map.setTerrain({ source: 'nd-dem', exaggeration: settings.terrain ? 1 : STANDARD_TERRAIN });
  terrainOn = !!settings.terrain;
  scenery?.setElevation(terrainOn ? (ll) => map.queryTerrainElevation(ll, { exaggerated: true }) : null);
  map.triggerRepaint();
}
// Ground height (metres) at [lon, lat]; `fallback` where the elevation tiles aren't loaded yet.
function groundAt(ll, fallback = 0) {
  if (!terrainOn) return 0;
  const e = map.queryTerrainElevation(ll, { exaggerated: true });
  return e == null || Number.isNaN(e) ? fallback : e;
}
// Place a car at ll facing h: on the ground, nose up or down with the road's slope
// (height measured under the front and rear axles, eased so it doesn't twitch).
function seat(v, ll, h, o, s, zE) {
  const obj = v.object, m = mapboxgl.MercatorCoordinate.fromLngLat(ll, 0);
  let z = 0, pitch = 0;
  if (terrainOn) {
    const half = (v.length ?? 4.7) * 0.4, fx = Math.sin(h) * half, fy = Math.cos(h) * half;
    const ef = groundAt(toLL(fx, fy, ll), NaN), eb = groundAt(toLL(-fx, -fy, ll), NaN);
    // Capped at 20°, steeper than any real street: the elevation data follows the ground,
    // not bridge decks, so at a tunnel portal or overpass it can drop away under the road.
    if (Number.isFinite(ef) && Number.isFinite(eb)) { z = (ef + eb) / 2 - zE; pitch = clamp(Math.atan2(ef - eb, 2 * half), -0.35, 0.35); }
    else z = groundAt(ll, zE) - zE;
  }
  obj.userData.pitch = lerp(obj.userData.pitch ?? pitch, pitch, 0.3);
  obj.position.set((m.x - o.x) / s, -(m.y - o.y) / s, z);
  obj.rotation.set(obj.userData.pitch, 0, -h, 'ZXY');   // yaw, then pitch about the car's own axle line
}

function applyLighting() {
  const L = LIGHTING[preset];
  if (!vehicleLayer.scene) return;
  vehicleLayer.hemi.intensity = L.hemi;
  vehicleLayer.sun.intensity = L.sun;
  vehicleLayer.rim.intensity = L.rim;
  const mats = new Set();
  for (const v of [vehicles.ego, ...vehicles.npcs.map((n) => n.car), ...tracked.map((t) => t.car)]) v?.materials.forEach((m) => mats.add(m));
  mats.forEach((m) => { m.envMapIntensity = L.env; });
}

/* ───────────────────────── your car ───────────────────────── */
let customTemplate = null;   // an imported .glb/.gltf, once loaded

function makeEgo() {
  if (settings.carModel === 'custom' && customTemplate) return addWetFx(customTemplate.make({ flip: settings.customFlip, scale: EGO_SCALE }));
  const id = CAR_BY_ID[settings.carModel] ? settings.carModel : DEFAULT_CAR;
  return addWetFx(buildVehicle(id, { color: settings.carColor, scale: EGO_SCALE }));
}

function setEgoCar() {
  if (!vehicleLayer.scene) return;
  const old = vehicles.ego;
  vehicles.ego = makeEgo();
  if (old) { vehicleLayer.scene.remove(old.object); old.dispose?.(); }
  vehicleLayer.scene.add(vehicles.ego.object);
  applyLighting();
  map?.triggerRepaint();
}

// Models whose geometry is ready. Traffic only switches to these, so a respawn never stalls
// a frame building a new body; the rest are prepared one at a time in the background.
const readyModels = new Set();
function buildTrafficCars() {
  if (!vehicleLayer.scene) return;
  const n = vehicles.npcs.find((x) => !x.car);
  if (n) { restyle(n); setTimeout(buildTrafficCars, 60); return; }
  applyLighting();
  const next = TRAFFIC_MIX.find(([id]) => !readyModels.has(id));
  if (!next) return;
  prepareVehicle(next[0]);
  readyModels.add(next[0]);
  setTimeout(buildTrafficCars, 120);
}

// Make this traffic car a new random model and colour (paint shades vary slightly too).
function restyle(n) {
  if (!vehicleLayer.scene) return;
  const pool = readyModels.size >= 4 ? TRAFFIC_MIX.filter(([id]) => readyModels.has(id)) : TRAFFIC_MIX;
  const model = weighted(pool);
  readyModels.add(model);
  const color = weighted(PAINT_FOR[model] || TRAFFIC_PAINT);
  if (n.car) { vehicleLayer.scene.remove(n.car.object); n.car.dispose(); }
  n.model = model; n.color = color;
  n.car = addWetFx(buildVehicle(model, { color, vary: true }));
  n.car.object.visible = false;
  const env = LIGHTING[preset].env;
  n.car.materials.forEach((m) => { m.envMapIntensity = env; });
  vehicleLayer.scene.add(n.car.object);
}

// Imported models are kept in IndexedDB (they can be tens of MB, too big for localStorage).
const fileStore = (() => {
  let dbp = null;
  const db = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('nightdrive', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const run = async (mode, fn) => {
    const store = (await db()).transaction('files', mode).objectStore('files');
    return new Promise((res, rej) => { const q = fn(store); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  };
  return {
    get: (k) => run('readonly', (s) => s.get(k)),
    set: (k, v) => run('readwrite', (s) => s.put(v, k)),
    del: (k) => run('readwrite', (s) => s.delete(k)),
  };
})();

async function restoreCustomCar() {
  if (settings.carModel !== 'custom') return;
  try {
    const data = await fileStore.get('customCar');
    if (!data) throw new Error('missing');
    customTemplate = await loadCustomModel(data, settings.customName);
    setEgoCar();
    $('carSummary').textContent = carLabel();
  } catch (e) {
    console.warn('Imported car could not be loaded', e);
    setSetting('carModel', DEFAULT_CAR);
  }
}

/* car picker */
let carPreview = null, carThumbs = null;
function openCars() {
  closeSettings();
  $('carSheet').classList.remove('hidden');
  carPreview ||= new CarPreview($('carCanvas'));
  requestAnimationFrame(() => {
    carPreview.resize();
    carThumbs ||= {};
    renderCars();
    showCarPreview();
    carPreview.start();
    setTimeout(fillThumbs, 120);
  });
}
// Thumbnails are drawn one at a time after the sheet opens, so it appears straight away.
function fillThumbs() {
  if (!carPreview || $('carSheet').classList.contains('hidden')) return;
  const ids = [...CARS.map((m) => m.id), ...(customTemplate ? ['custom'] : [])];
  const id = ids.find((k) => !carThumbs[k]);
  if (!id) return;
  carThumbs[id] = id === 'custom' ? carPreview.snapshot(customTemplate.make, null, 300, 175) : carPreview.snapshot(id, 'silver', 300, 175);
  carPreview.resize();
  showCarPreview();   // the snapshot borrowed the preview: put the chosen car back
  const img = document.querySelector(`.car-tile[data-model="${id}"] img`);
  if (img) img.src = carThumbs[id];
  setTimeout(fillThumbs, 40);
}
function closeCars() { $('carSheet').classList.add('hidden'); carPreview?.stop(); }
function showCarPreview() {
  if (!carPreview) return;
  if (settings.carModel === 'custom' && customTemplate) carPreview.show((o) => customTemplate.make({ ...o, flip: settings.customFlip }));
  else carPreview.show(CAR_BY_ID[settings.carModel] ? settings.carModel : DEFAULT_CAR, settings.carColor);
}
function carLabel() {
  if (settings.carModel === 'custom' && customTemplate) return customTemplate.name;
  const m = CAR_BY_ID[settings.carModel] || CAR_BY_ID[DEFAULT_CAR];
  return `${m.like.split(' · ')[0]} · ${(CAR_COLORS.find((c) => c.id === settings.carColor) || CAR_COLORS[0]).name}`;
}
function renderCars() {
  const custom = settings.carModel === 'custom' && customTemplate;
  const m = CAR_BY_ID[settings.carModel] || CAR_BY_ID[DEFAULT_CAR];
  $('carName').textContent = custom ? customTemplate.name : m.like;
  $('carLike').textContent = custom ? `Imported model · ${customTemplate.stats.tris.toLocaleString()} triangles` : `${m.name} · lookalike, no badges`;
  $('carColors').classList.toggle('hidden', !!custom);
  $('carColors').innerHTML = CAR_COLORS.map((c) => `<button data-color="${c.id}" title="${c.name}" class="${c.id === settings.carColor ? 'on' : ''}" style="background:#${c.hex.toString(16).padStart(6, '0')}"></button>`).join('');
  const tiles = CARS.map((c) => `<button class="car-tile${!custom && c.id === settings.carModel ? ' on' : ''}" data-model="${c.id}"><img alt="" src="${carThumbs?.[c.id] || ''}"><b>${c.like}</b><small>${c.name}</small></button>`);
  if (customTemplate) tiles.push(`<button class="car-tile${custom ? ' on' : ''}" data-model="custom"><img alt="" src="${carThumbs?.custom || ''}"><b>${escapeHtml(customTemplate.name)}</b><small>Your imported model</small></button>`);
  $('carList').innerHTML = tiles.join('');
  $('carFlip').classList.toggle('hidden', !custom);
  $('carRemove').classList.toggle('hidden', !customTemplate);
  $('carSummary').textContent = carLabel();
}
function pickCar(id) {
  if (id === 'custom' && !customTemplate) return;
  setSetting('carModel', id);
  setEgoCar(); renderCars(); showCarPreview();
}
function pickColor(id) {
  if (settings.carModel === 'custom') return;
  setSetting('carColor', id);
  setEgoCar(); renderCars(); showCarPreview();
}
async function importCar(file) {
  if (!file) return;
  if (file.size > 80e6) { toast('That file is over 80 MB, too big to drive around'); return; }
  toast('Loading your model…', 6000);
  try {
    const data = file.name.toLowerCase().endsWith('.gltf') ? await file.text() : await file.arrayBuffer();
    const name = file.name.replace(/\.(glb|gltf)$/i, '').replace(/[_-]+/g, ' ').trim() || 'Your car';
    const tpl = await loadCustomModel(data, name);
    await fileStore.set('customCar', data);
    customTemplate = tpl;
    settings.customName = name; settings.customFlip = false;
    if (carThumbs && carPreview) { carThumbs.custom = carPreview.snapshot(tpl.make, null, 300, 175); carPreview.resize(); }
    pickCar('custom');
    toast(`${name} loaded. If it drives backwards, tap Turn around.`, 4500);
  } catch (e) {
    console.warn('Import failed', e);
    const msg = /buffer|uri|external/i.test(e.message || '') ? 'This .gltf needs separate files. Export it as a single .glb instead.' : `Couldn't read that model: ${e.message || e}`;
    toast(msg, 5000);
  }
}
async function removeCustomCar() {
  await fileStore.del('customCar').catch(() => {});
  customTemplate = null;
  if (carThumbs) delete carThumbs.custom;
  settings.customName = '';
  if (settings.carModel === 'custom') pickCar(DEFAULT_CAR); else renderCars();
  toast('Imported model removed');
}
function bindCars() {
  $('carSummary').textContent = carLabel();
  $('openCars').onclick = openCars;
  $('carClose').onclick = closeCars;
  $('carSheet').addEventListener('click', (e) => {
    if (e.target === $('carSheet')) return closeCars();
    const t = e.target.closest('[data-model]');
    if (t) return pickCar(t.dataset.model);
    const c = e.target.closest('[data-color]');
    if (c) return pickColor(c.dataset.color);
  });
  $('carImport').onclick = () => $('carFile').click();
  $('carFile').onchange = (e) => { importCar(e.target.files[0]); e.target.value = ''; };
  $('carFlip').onclick = () => { setSetting('customFlip', !settings.customFlip); setEgoCar(); showCarPreview(); };
  $('carRemove').onclick = removeCustomCar;
  restoreCustomCar();
}

/* ───────────────────────── boot / token ───────────────────────── */
function showGate(msg) {
  $('gate').classList.remove('hidden');
  $('gateMsg').textContent = msg || '';
  $('tokenInput').focus();
}
$('gateForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const t = $('tokenInput').value.trim();
  if (!t.startsWith('pk.')) { $('gateMsg').textContent = 'Use a public token. It starts with "pk."'; return; }
  localStorage.setItem(TOKEN_KEY, t);
  localStorage.removeItem(OFFLINE_ONLY_KEY);
  location.reload();
});
if (OFFLINE_SUPPORTED) {
  $('gateOffline').classList.remove('hidden');
  $('gateOffline').onclick = () => { localStorage.setItem(OFFLINE_ONLY_KEY, '1'); boot(); };
}

// Brighten Standard's procedural facades so a good share of windows glow at night,
// in a warm/cool mix like a real city block. Returns false if the layer isn't there.
function tuneFacades(style) {
  const layer = style.layers?.find((l) => l.id === 'procedural-buildings');
  if (!layer) return false;
  const night = ['match', ['config', 'lightPreset'], 'day', 0, 'dawn', 0.5, 1];
  layer.paint['building-facade-emissive-chance'] =
    ['interpolate', ['linear'], ['measure-light', 'brightness'], 0.1, 0.55, 0.3, 0.2, 0.45, 0];
  const strength = layer.paint['building-emissive-strength'];
  // [..., ['match', ['get','building-part'], 'roof', r, 'window', W, 'door', d, other]]
  const parts = strength[strength.length - 1];
  const wi = parts.indexOf('window');
  if (wi > 0) parts[wi + 1] = ['*', night, ['random', 0.55, 1, ['id']]];
  const di = parts.indexOf('door');
  if (di > 0) parts[di + 1] = ['*', night, 0.9];
  const color = layer.paint['building-color'];
  const walk = (node) => {
    if (!Array.isArray(node)) return false;
    if (node[0] === 'match' && Array.isArray(node[1]) && node[1][1] === 'building-part') {
      const i = node.indexOf('window');
      node[i + 1] = ['case', ['<', ['random', 0, 1, ['id']], 0.72], 'hsl(38, 90%, 72%)', 'hsl(205, 60%, 78%)'];
      return true;
    }
    return node.some(walk);
  };
  walk(color);
  layer.paint['building-flood-light-intensity'] =
    ['interpolate', ['linear'], ['measure-light', 'brightness'], 0.015, 0.6, 0.03, 0];
  return true;
}

async function loadStyle() {
  try {
    const res = await fetch(`https://api.mapbox.com/styles/v1/mapbox/standard?access_token=${TOKEN}`);
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    // Indoor-floor expressions only resolve when Standard is loaded by URL; indoor maps
    // are off in this app, so drop those layers and treat "is-active-floor" as false.
    const noFloors = (n) => {
      if (Array.isArray(n)) return n[0] === 'is-active-floor' ? false : n.map(noFloors);
      if (n && typeof n === 'object') for (const k in n) n[k] = noFloors(n[k]);
      return n;
    };
    data.layers = data.layers.filter((l) => !l.id.startsWith('indoor')).map(noFloors);
    if (!tuneFacades(data)) throw new Error('no facade layer');
    return {
      version: 8,
      imports: [{ id: 'basemap', url: '', data }],
      sources: {},
      layers: [],
    };
  } catch (err) {
    console.warn('Using stock Standard style:', err);
    return 'mapbox://styles/mapbox/standard';
  }
}

// Render resolution for the graphics preset (Mapbox fixes it when the map is created).
const pixelRatioFor = (q) => Math.min(window.devicePixelRatio || 1, q === 'auto' ? 2 : QUALITY[q]?.pixelRatio ?? 2);
const bootPixelRatio = pixelRatioFor(settings.quality);
async function boot() {
  $('gate').classList.add('hidden');
  if (TOKEN) mapboxgl.accessToken = TOKEN;
  await refreshRegions();
  mapMode = wantMapMode();
  const style = await styleFor(mapMode);
  map = new mapboxgl.Map({
    container: 'map',
    style,
    ...(mapMode === 'online' ? { config: { basemap: { lightPreset: preset, show3dFacades: true, showHdRoads: false, show3dTrees: false } } } : {}),
    center: car.ll, zoom: cam.zoom, pitch: cam.pitch, bearing: 0,
    projection: 'mercator', maxPitch: 85, maxZoom: 24,
    pixelRatio: bootPixelRatio,
    antialias: true, attributionControl: false, logoPosition: 'bottom-right',
  });
  // Handy for debugging in the console.
  window.ndMap = map;
  window.ndDebug = {
    vehicles, car, get trip() { return trip; }, setSimMul: (m) => { simMul = m; }, cornerLimit,
    get driveMode() { return driveMode; }, gpsTest: () => { driveMode = 'gps'; }, routeLL: (d) => toLL(...trip.route.pointAt(d), trip.route.ref), fakeFix: (ll, speed = 0, heading = null) => { gpsFix = { ll, speed, heading, at: performance.now() }; },
    setMapMode: (mode) => setMapMode(mode, { force: true }), get mapMode() { return mapMode; },
    get scenery() { return scenery; }, get map() { return map; }, get clock() { return sceneClock; }, cam,
    fetchRoute, nav: (lngLat, name = 'Test') => navigateTo({ name, lngLat }),
    get preview() { return carPreview; },
    jump: (d) => { car.d = d; car.commit = -1; car.signDone = null; spawnTraffic(); },
    // Run the simulation for `sec` seconds without animation frames (for testing while the
    // page is in the background), calling probe() after every step; then draw one frame.
    advance(sec, step = 1 / 30, probe = null) {
      for (let t = 0; t < sec; t += step) { frame(step); probe?.(); }
      map._render?.();
    },
    lanesOf: (n) => lanesOf(n, n.d), npcSide: (n) => npcSide(n),
    setDriveMode: (m) => setDriveMode(m, { quiet: true }),
    get driveTime() { return driveTime; }, startNavigation: () => startNavigation(),
    flow, feed, get weather() { return weatherNow; }, get quality() { return qualityLevel(); }, autoQuality,
    tracked, signLimit, setWeather: (w) => setSetting('weather', w), set: (k, v) => setSetting(k, v), opLines: () => opLines, groundAt: (ll) => groundAt(ll, null),
  };
  weather = new Weather(() => { weatherT = 0; });
  feed.setUrl(COMMA_OK ? settings.perceptionUrl : '');
  watchBattery();
  map.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-right');
  setInteractive(false);
  map.on('style.load', onStyleLoad);
  map.on('error', (e) => {
    const status = e?.error?.status;
    if (TOKEN && mapMode === 'online' && (status === 401 || status === 403)) {
      localStorage.removeItem(TOKEN_KEY);
      showGate('Mapbox rejected that token. Check it and try again.');
    }
  });
  map.on('contextmenu', onContextMenu);
  bindUI();
  bindOffline();
  bindCars();
  bindCameraInput();
  startAppUpdates();
  setInterval(tickClock, 1000); tickClock();
  requestAnimationFrame(loop);
}

let styleBooted = false;
function onStyleLoad() {
  const online = mapMode === 'online';
  if (online) {
    map.setConfigProperty('basemap', 'lightPreset', preset);
    map.setConfigProperty('basemap', 'showPointOfInterestLabels', true);
    map.setConfigProperty('basemap', 'showTransitLabels', false);
    map.setConfigProperty('basemap', 'show3dFacades', true);
    map.setConfigProperty('basemap', 'showHdRoads', false);   // our own road (roads.js) replaces it
    map.setConfigProperty('basemap', 'show3dTrees', false);   // no trees for now, ours or Mapbox's
  }
  // Standard has slots for app layers; the offline style doesn't, so those go under its labels.
  const labels = online ? undefined : map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  const addLayer = (spec) => {
    if (!online) delete spec.slot;
    map.addLayer(spec, labels);
  };

  // Live traffic for the whole city (moderate and worse), drawn on each side of the road.
  if (online) map.addSource('traffic', { type: 'vector', url: 'mapbox://mapbox.mapbox-traffic-v1' });
  if (online) map.addLayer({
    id: 'traffic', type: 'line', source: 'traffic', 'source-layer': 'traffic', slot: 'middle',
    filter: ['in', ['get', 'congestion'], ['literal', ['moderate', 'heavy', 'severe']]],
    layout: { 'line-join': 'round', 'line-cap': 'round', visibility: settings.trafficMap ? 'visible' : 'none' },
    paint: {
      'line-color': ['match', ['get', 'congestion'], 'moderate', CONGESTION.moderate, 'heavy', CONGESTION.heavy, CONGESTION.severe],
      'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 12, 1.2, 16, 3, 20, 7],
      'line-offset': ['interpolate', ['exponential', 1.6], ['zoom'], 12, 1, 16, 3, 20, 9],
      'line-opacity': 0.75, 'line-emissive-strength': 1,
    },
  });

  // Green areas (parks, lawns, woods): a lusher grass colour, and the shapes bushes and
  // grass tufts are scattered over.
  if (online) {
    map.addSource('nd-green', { type: 'vector', url: 'mapbox://mapbox.mapbox-streets-v8' });
    map.addLayer({
      id: 'nd-green-fill', type: 'fill', source: 'nd-green', 'source-layer': 'landuse', slot: 'bottom',
      filter: ['in', ['get', 'class'], ['literal', GREEN_CLASSES]],
      paint: { 'fill-color': '#5c8f3d', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 15, 0.5] },
    });
    addDriveTimeLayers(map);
    driveTime ||= new DriveTime(map, TOKEN);
    driveTime.restore();
  }
  // Every street around us, then the road we're on (drawn from our own lane model) on top.
  addCityRoadLayers(addLayer, pxPerMetre(car.ll[1]),
    online ? { source: 'nd-green', sourceLayer: 'road' } : { source: 'offline', sourceLayer: 'roads' });
  map.addSource('nd-road', { type: 'geojson', data: roadEmpty(), tolerance: 0.05, buffer: 16 });
  roadShown = false;
  addRoadLayers(addLayer, undefined, pxPerMetre(car.ll[1]));

  map.addSource('alts', { type: 'geojson', data: emptyFC() });
  addLayer({
    id: 'alt-line', type: 'line', source: 'alts', slot: 'middle',
    layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' },
    paint: { 'line-color': '#b4bdcc', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 5, 16, 10], 'line-opacity': 0.85, 'line-emissive-strength': 1 },
  });
  if (!styleBooted) map.on('click', 'alt-line', (e) => { const i = e.features?.[0]?.properties?.i; if (i != null) switchToAlt(+i); });

  map.addSource('route', { type: 'geojson', data: emptyFC(), lineMetrics: true });
  addLayer({
    id: 'route-glow', type: 'line', source: 'route', slot: 'middle',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#2f6bff', 'line-opacity': 0.35, 'line-blur': 6, 'line-emissive-strength': 1, 'line-width': 10 },
  });
  addLayer({
    id: 'route-line', type: 'line', source: 'route', slot: 'middle',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#4d93ff', 'line-opacity': 0.9, 'line-emissive-strength': 1, 'line-width': 4 },
  });

  map.addSource('dest', { type: 'geojson', data: emptyFC() });
  addLayer({
    id: 'dest-ring', type: 'circle', source: 'dest', slot: 'middle', filter: ['==', '$type', 'Point'],
    paint: {
      'circle-color': '#4d93ff', 'circle-opacity': 0.35, 'circle-blur': 0.6, 'circle-pitch-alignment': 'map',
      'circle-emissive-strength': 1,
      'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 12, 4, 22, 400],
    },
  });
  addLayer({
    id: 'dest-beam', type: 'fill-extrusion', source: 'dest', filter: ['==', '$type', 'Polygon'],
    paint: {
      'fill-extrusion-color': '#4d93ff', 'fill-extrusion-height': 90, 'fill-extrusion-base': 0,
      'fill-extrusion-opacity': 0.45, 'fill-extrusion-emissive-strength': 1,
    },
  });

  map.addSource('stops', { type: 'geojson', data: emptyFC() });
  addLayer({
    id: 'stop-dot', type: 'circle', source: 'stops', slot: 'middle',
    paint: {
      'circle-color': '#ffb03b', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2,
      'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 12, 5, 18, 10, 22, 40],
      'circle-pitch-alignment': 'map', 'circle-emissive-strength': 1,
    },
  });

  map.addLayer(vehicleLayer);
  if (online && !map.getSource('nd-dem')) {
    map.addSource('nd-dem', { type: 'raster-dem', url: 'mapbox://mapbox.mapbox-terrain-dem-v1', tileSize: 512, maxzoom: 14 });
  }
  applyTerrain();
  particleK = -1; weatherT = 0;   // rain/snow and wet roads belong to the style: put them back

  if (styleBooted) { restoreTripLayers(); return; }
  styleBooted = true;
  // Start where the user actually is; fall back to a demo spot downtown.
  idleCamera();
  cam.pitch = cam.tPitch; cam.zoom = cam.tZoom; cam.pad = cam.tPad;
  locateAtStart();
}

// After switching between the online and downloaded map, put the current trip back on it.
function restoreTripLayers() {
  if (!trip) return;
  map.getSource('route').setData({ type: 'Feature', properties: {}, geometry: trip.ribbon.geometry });
  setRouteWidths(trip.route.ref[1]);
  setRouteColors(trip.route, trip.cong);
  map.getSource('dest').setData(destFeatures(trip.dest));
  map.getSource('stops').setData(stopFeatures(trip.stops));
  setAlts();
  trip.trim = -1;
  trip.roadAt = null;
  updateRoads(true);
}

async function locateAtStart() {
  setFrom('Locating you…', false);
  if (!navigator.geolocation) { noLocation(); return; }
  setDriveMode('gps', { quiet: true });
  const fix = await waitForFix(9000);
  if (fix) {
    car.ll = fix.ll.slice(); gpsPos = fix.ll.slice();
    setFrom('Your location', true);
    applyPreset();
  } else {
    if (driveMode === 'gps') setDriveMode('sim', { quiet: true });
    noLocation();
  }
  renderChips();
}

function noLocation() {
  setFrom('Downtown San Francisco (demo)', false);
  toast('Location is off, so trips start downtown San Francisco', 3500);
  renderChips();
}

let fromLabel = { text: '', live: false };
function setFrom(text, live) {
  fromLabel = { text, live: !!live };
  showFrom(text, live);
}
function showFrom(text, live) {
  $('fromName').textContent = text;
  $('fromDot').classList.toggle('live', !!live);
}

function waitForFix(ms) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (gpsFix) return resolve(gpsFix);
      if (driveMode !== 'gps' || performance.now() - t0 > ms) return resolve(null);
      setTimeout(tick, 150);
    };
    tick();
  });
}

// Where a new route starts: the live GPS position, or the car in simulated mode.
async function originLL() {
  if (driveMode !== 'gps') return car.ll.slice();
  if (gpsFix) return gpsFix.ll.slice();
  toast('Waiting for your location…', 4000);
  const fix = await waitForFix(10000);
  if (fix) return fix.ll.slice();
  toast("Couldn't get your location");
  return null;
}

const emptyFC = () => ({ type: 'FeatureCollection', features: [] });

/* ───────────────────────── routing / search ───────────────────────── */
// Driving directions from `from` through `waypoints` (stops, then the destination).
// Uses live traffic where Mapbox allows it (up to 3 points), plain driving otherwise.
async function fetchRoute(from, waypoints, headingDeg) {
  const pts = [from, ...waypoints];
  const coords = pts.map((p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`).join(';');
  const exclude = [settings.avoidTolls && 'toll', settings.avoidHighways && 'motorway', settings.avoidFerries && 'ferry'].filter(Boolean).join(',');
  const q = [
    'geometries=geojson', 'overview=full', 'steps=true', 'banner_instructions=true', 'voice_instructions=true',
    `voice_units=${metric() ? 'metric' : 'imperial'}`, 'annotations=maxspeed,congestion,congestion_numeric,speed,duration',
    `alternatives=${waypoints.length === 1}`, exclude && `exclude=${exclude}`, `access_token=${TOKEN}`,
  ].filter(Boolean).join('&');
  const once = async (profile, extra) => {
    const res = await fetch(`https://api.mapbox.com/directions/v5/mapbox/${profile}/${coords}?${q}${extra}`);
    const j = await res.json();
    if (!res.ok || j.code !== 'Ok' || !j.routes?.length) throw new Error(j.message || 'No route found');
    return j.routes;
  };
  const bearing = headingDeg == null ? null
    : `&bearings=${Math.round(((headingDeg % 360) + 360) % 360)},60${';'.repeat(waypoints.length)}`;
  const profiles = pts.length <= 3 ? ['driving-traffic', 'driving'] : ['driving'];
  let err;
  for (const profile of profiles) {
    for (const extra of bearing ? [bearing, ''] : ['']) {
      try { return await once(profile, extra); } catch (e) { err = e; }
    }
  }
  throw err;
}

async function searchPlaces(q) {
  if (!canUseOnline('Search')) return [];
  const p = car.ll;
  const url = `https://api.mapbox.com/search/searchbox/v1/forward?q=${encodeURIComponent(q)}&proximity=${p[0]},${p[1]}&limit=6&access_token=${TOKEN}`;
  const j = await (await fetch(url)).json();
  return (j.features || []).map((f) => ({
    name: f.properties.name,
    sub: f.properties.full_address || f.properties.place_formatted || '',
    lngLat: f.geometry.coordinates,
  }));
}

async function reverseName(ll) {
  try {
    const url = `https://api.mapbox.com/search/geocode/v6/reverse?longitude=${ll[0]}&latitude=${ll[1]}&limit=1&access_token=${TOKEN}`;
    const j = await (await fetch(url)).json();
    return j.features?.[0]?.properties?.name || null;
  } catch { return null; }
}

// Route to a destination (and any stops on the way) from wherever we are now.
async function navigateTo(place, { keepSpeed = false, stops = [] } = {}) {
  closeResults();
  stopEditing();
  const from = await originLL();
  if (!from) return false;
  if (!canUseOnline('New routes')) return false;
  toast(stops.length ? 'Finding route with stops…' : 'Finding route…', 1500);
  // Only constrain the start direction when actually moving; parked, any direction will do.
  const heading = car.v > 2 ? car.heading / DEG : null;
  let routes;
  try { routes = await fetchRoute(from, [...stops.map((p) => p.lngLat), place.lngLat], heading); }
  catch (err) { toast(err.message || 'Routing failed'); return false; }
  if (routes[0].geometry.coordinates.length < 2) { toast('You are already there'); return false; }

  // A new destination while not driving one: show the route from above first; Go starts it.
  const preview = !keepSpeed && (!trip || trip.arrived || !!trip.preview);
  startTrip(place, routes[0], { stops, alts: routes.slice(1), keepSpeed, from, preview });
  if (place.name !== 'Dropped pin' && !keepSpeed) remember(place);
  if (place.name === 'Dropped pin') {
    reverseName(place.lngLat).then((n) => { if (n && trip && trip.dest === place.lngLat) { trip.name = n; place.name = n; updateDestName(); } });
  }
  if (!keepSpeed && trip.alts.length) {
    toast(preview ? `${trip.alts.length} other route${trip.alts.length > 1 ? 's' : ''} in grey · tap one to use it`
      : `${trip.alts.length} other route${trip.alts.length > 1 ? 's' : ''} · tap the pin button to compare`, 3200);
  }
  return true;
}

function rerouteTrip() {
  if (trip) return navigateTo(trip.place, { keepSpeed: true, stops: trip.stops });
}

function startTrip(place, r, { stops = [], alts = [], keepSpeed = false, from = null, keepD = false, preview = false } = {}) {
  const route = new Route(r.geometry.coordinates, { smooth: true });
  const nseg = route.pts.length - 1;
  const ann = (key) => r.legs.flatMap((l) => l.annotation?.[key] || []);
  const cong = ann('congestion');
  const congNum = ann('congestion_numeric');

  const rawLimits = ann('maxspeed');
  const limits = new Float32Array(nseg);
  let last = DEFAULT_LIMIT;
  for (let i = 0; i < nseg; i++) {
    const m = rawLimits[i];
    if (m && m.speed) last = m.unit === 'mph' ? m.speed / MS_TO_MPH : m.speed / 3.6;
    limits[i] = last;
  }
  // Seconds left from the start of each segment, from Mapbox's traffic-aware segment times.
  const rawDur = ann('duration');
  let remDur = null;
  if (rawDur.length >= nseg * 0.98) {
    remDur = new Float32Array(nseg + 1);
    for (let i = nseg - 1; i >= 0; i--) remDur[i] = remDur[i + 1] + (rawDur[i] || 0);
  }

  // How fast traffic moves along the route (fraction of the limit), from live traffic.
  const flowK = flowProfile({ cum: route.cum, limits, speed: ann('speed'), cong, congNum });

  const { steps, voice, legEnds } = buildSteps(r, route, stops, place);
  const corners = cornerZones(route);
  const lanes = buildLanes(route, r.legs, steps);
  trip = {
    route, raw: r, limits, remDur, steps, voice, voiceIdx: 0, legEnds,
    stops: stops.slice(), legIdx: 0, dwell: 0,
    place, name: place.name, dest: place.lngLat,
    duration: r.duration, typical: r.duration_typical ?? null, alts,
    arrived: false, trim: -1, cong, congNum, flowK, corners, junctions: buildJunctions(route, r.legs, corners),
    controls: trafficControls(route, r.legs), arrows: laneArrows(route, r.legs, lanes), medians: [],
    stepNames: r.legs.flatMap((l) => l.steps.map((s) => s.name || '')),
    splits: buildSplits(route, r.legs, corners),
    signals: [], sigWait: 0,
    preview, starting: false,   // preview: shown from above until Go; starting: camera flying down
    lanes, ribbon: ribbonGeometry(route, lanes),
    limitAt(d) { return this.limits[Math.min(this.limits.length - 1, this.route.index(d))]; },
    flowAt(d) { return this.flowK[Math.min(this.flowK.length - 1, this.route.index(d))] ?? 1; },
  };
  trip.road = roadModel(route, lanes, r.legs, []);
  Object.assign(trip.road, { arrows: trip.arrows, controls: trip.controls, medians: trip.medians });
  trip.signals = scenery ? scenery.setRoute(route, r.legs, projectNear, (d, side) => roadside(trip.road, d, side)) : [];
  trip.road.signals = trip.signals.map((s) => s.d);
  scenery?.setSigns(signList());
  car.commit = -1;
  car.signDone = null; car.signWait = 0;
  if (!keepSpeed) car.v = 0;
  if (driveMode === 'sim') {
    let d = 0;
    if (keepD) { const pr = route.project(toXY(car.ll, route.ref)); if (pr.dist < 30) d = pr.d; }
    car.d = d;
    const p = placeEgo(route, d);
    car.ll = p.ll; car.heading = p.h;
  } else {
    car.d = route.project(toXY(from || gpsPos || car.ll, route.ref)).d;
  }
  trip.voiceIdx = trip.voice.findIndex((v) => v.d >= car.d - 5);
  if (trip.voiceIdx < 0) trip.voiceIdx = trip.voice.length;

  map.getSource('route').setData({ type: 'Feature', properties: {}, geometry: trip.ribbon.geometry });
  setRouteWidths(route.ref[1]);
  setRouteColors(route, cong);
  updateRoads(true);
  map.getSource('dest').setData(destFeatures(place.lngLat));
  map.getSource('stops').setData(stopFeatures(trip.stops));
  setAlts();
  autoQuality.hold(6);   // route setup and fresh tiles make a few slow frames: don't judge those
  flowT = 0; updateFlow(0);
  spawnTraffic();
  setTripUI(true);
  if (preview) { cam.idleView = false; if (!keepD) routeOverview(); }
  else if (cam.idleView) { cam.idleView = false; if (cam.mode !== 'explore') setCamMode('chase'); }
  updateWakeLock();
}

// Turn-by-turn steps for every leg. Mapbox attaches each banner (road name, lanes) to the
// step *before* its maneuver, so step i takes its banner from step i − 1.
function buildSteps(r, route, stops, place) {
  const steps = [], voice = [], legEnds = [];
  let acc = 0;
  r.legs.forEach((leg, li) => {
    leg.steps.forEach((s, si) => {
      const len = polyLen(s.geometry.coordinates, route.ref);
      const ban = si > 0 ? leg.steps[si - 1].bannerInstructions || [] : [];
      const primary = ban[0]?.primary;
      const laneBan = ban.find((b) => b.sub?.components?.some((c) => c.type === 'lane'));
      const arrive = s.maneuver.type === 'arrive';
      steps.push({
        d: acc, type: s.maneuver.type, mod: s.maneuver.modifier ?? primary?.modifier,
        text: arrive ? (li < stops.length ? stops[li].name : place.name) : (primary?.text || s.name || s.maneuver.instruction),
        lanes: laneBan ? laneBan.sub.components.filter((c) => c.type === 'lane') : null,
      });
      for (const v of s.voiceInstructions || []) voice.push({ d: acc + len - v.distanceAlongGeometry, text: v.announcement });
      acc += len;
    });
    legEnds.push(acc);
  });
  const k = acc > 0 ? route.length / acc : 1;
  steps.forEach((s) => { s.d *= k; });
  voice.forEach((v) => { v.d = Math.max(0, v.d * k); });
  voice.sort((a, b) => a.d - b.d);
  return { steps, voice, legEnds: legEnds.map((e) => e * k) };
}

// Colour the route by live congestion, Tesla-style: blue when clear, amber → red when slow.
const CONGESTION = { moderate: '#f5a623', heavy: '#ff5a3c', severe: '#d0103a' };
function setRouteColors(route, cong) {
  const base = '#4d93ff';
  const stops = [];
  let cur = base;
  for (let i = 0; i < route.pts.length - 1; i++) {
    const c = CONGESTION[cong[i]] || base;
    if (c === cur) continue;
    cur = c;
    const p = trip?.ribbon ? ribbonProgress(trip.ribbon, route.cum[i]) : route.cum[i] / (route.length || 1);
    const lastStop = stops[stops.length - 1];
    if (lastStop && p <= lastStop[0] + 1e-6) lastStop[1] = c; else stops.push([p, c]);
  }
  const expr = ['step', ['line-progress'], base];
  for (const [p, c] of stops) if (p > 0) expr.push(p, c);
  if (expr.length === 3) expr.push(0.5, base);
  map.setPaintProperty('route-line', 'line-gradient', expr);
}

function stopFeatures(stops) {
  return { type: 'FeatureCollection', features: stops.map((p, i) => ({ type: 'Feature', properties: { i: i + 1 }, geometry: { type: 'Point', coordinates: p.lngLat } })) };
}

// Add a stop before the destination (stops are visited in the order they were added).
async function addStop(place) {
  if (!trip) return navigateTo(place);
  if (trip.stops.length >= 8) return toast('Up to 8 stops per trip');
  const ok = await navigateTo(trip.place, { keepSpeed: true, stops: [...trip.stops, place] });
  if (ok) toast(`Stop added · ${place.name}`);
}

function reachStop() {
  const s = trip.stops.shift();
  trip.legIdx++;
  trip.dwell = 0;
  map.getSource('stops').setData(stopFeatures(trip.stops));
  toast(`Arrived at stop · ${s.name}`, 3000);
  updateDestName();
}

function updateDestName() {
  if (!trip) return;
  const n = trip.stops.length;
  $('destName').textContent = n ? `${trip.name} · via ${trip.stops[0].name}${n > 1 ? ` +${n - 1}` : ''}` : trip.name;
}

/* ── alternate routes (shown in the overview) ── */
let altMarkers = [];
function setAlts() {
  const alts = trip?.alts || [];
  map.getSource('alts')?.setData({
    type: 'FeatureCollection',
    features: alts.map((a, i) => ({ type: 'Feature', properties: { i }, geometry: a.geometry })),
  });
  showAlts(cam.mode === 'explore' && alts.length > 0);
}

function showAlts(on) {
  altMarkers.forEach((m) => m.remove());
  altMarkers = [];
  if (!map.getLayer('alt-line')) return;
  map.setLayoutProperty('alt-line', 'visibility', on ? 'visible' : 'none');
  if (!on || !trip) return;
  const main = trip.route;
  const pill = (ll, html, cls, onClick) => {
    const el = document.createElement('div');
    el.className = `alt-pill ${cls}`;
    el.innerHTML = html;
    if (onClick) el.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    altMarkers.push(new mapboxgl.Marker({ element: el }).setLngLat(ll).addTo(map));
  };
  pill(main.coords[Math.floor(main.coords.length * 0.55)], `<b>${fmtDur(remainingSeconds())}</b>`, 'main');
  trip.alts.forEach((a, i) => {
    // Label each alternative where it runs furthest from the current route.
    const c = a.geometry.coordinates;
    let best = c[Math.floor(c.length / 2)], far = -1;
    for (let k = 0; k < c.length; k += Math.max(1, Math.floor(c.length / 40))) {
      const dist = main.project(toXY(c[k], main.ref)).dist;
      if (dist > far) { far = dist; best = c[k]; }
    }
    const diff = Math.round((a.duration - trip.duration) / 60);
    const note = diff > 0 ? `+${diff} min` : diff < 0 ? `${-diff} min faster` : 'same time';
    pill(best, `<b>${fmtDur(a.duration)}</b> · ${note}`, '', () => switchToAlt(i));
  });
}

function switchToAlt(i) {
  if (!trip?.alts[i]) return;
  const alt = trip.alts[i];
  const others = trip.alts.filter((_, k) => k !== i).concat([trip.raw]);
  startTrip(trip.place, alt, { stops: trip.stops, alts: others, keepSpeed: true, keepD: true, preview: trip.preview });
  toast('Switched route');
}

// Route line drawn in real-world metres (its geometry already runs down our lane).
function setRouteWidths(lat) {
  const ppm = (z) => (512 * 2 ** z) / (40075016.686 * Math.cos(lat * DEG));
  for (const id of ['nd-line', 'nd-dash']) {
    if (map.getLayer(id)) map.setPaintProperty(id, 'line-width', ['interpolate', ['exponential', 2], ['zoom'], 14, 0.13 * ppm(14), 22, 0.13 * ppm(22)]);
  }
  const metres = (m, minPx) => ['interpolate', ['exponential', 2], ['zoom'], 12, minPx, 17, Math.max(minPx, m * ppm(17)), 22, m * ppm(22)];
  map.setPaintProperty('route-line', 'line-width', metres(1.7, 4));
  map.setPaintProperty('route-glow', 'line-width', metres(3.6, 10));
}

function destFeatures(ll) {
  const ring = [];
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ring.push(toLL(Math.cos(a) * 2.2, Math.sin(a) * 2.2, ll));
  }
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: ll } },
      { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } },
    ],
  };
}

function endTrip() {
  if (trip && driveMode === 'sim') {
    // A simulated trip leaves the car wherever it stopped; the next route starts there.
    const at = car.ll.slice();
    setFrom('Where the car stopped', false);
    reverseName(at).then((n) => { if (n && !trip && driveMode === 'sim' && car.ll[0] === at[0]) setFrom(n, false); });
  }
  trip = null;
  car.v = 0;
  scenery?.clear();
  for (const n of vehicles.npcs) n.visible = false;
  map.getSource('route')?.setData(emptyFC());
  updateRoads();
  map.getSource('dest')?.setData(emptyFC());
  map.getSource('stops')?.setData(emptyFC());
  setAlts();
  setTripUI(false);
  idleCamera();
  updateWakeLock();
  stopSpeech();
}

// With no trip the car isn't on a known road, so a low chase cam can end up inside a
// building. Sit higher up instead, like a map app waiting for a destination.
function idleCamera() {
  if (cam.mode === 'explore' || trip) return;
  setCamMode('high');
  cam.idleView = true;
}

function arrive() {
  if (!trip || trip.arrived) return;
  trip.arrived = true;
  toast(`Arrived · ${trip.name}`, 3500);
  const t = trip;
  setTimeout(() => { if (trip === t) endTrip(); }, 3500);
}

function teleport(ll) {
  endTrip();
  setDriveMode('sim', { quiet: true });
  car.ll = ll.slice();
  car.v = 0;
  setFrom('Dropped pin', false);
  reverseName(ll).then((n) => { if (n && driveMode === 'sim' && car.ll[0] === ll[0]) setFrom(n, false); });
  toast('Car placed. Where are you going?');
  $('search').focus();
}

// Switch to live GPS (asking for permission if needed) and reroute from there.
async function useMyLocation() {
  if (!navigator.geolocation) return toast('Location is not available in this browser');
  if (driveMode !== 'gps') setDriveMode('gps');
  toast('Finding your location…');
  const fix = await waitForFix(10000);
  if (!fix) return;
  setFrom('Your location', true);
  recenter();
  if (trip) rerouteTrip();
  else toast('Using your location');
}

/* ───────────────────────── traffic ───────────────────────── */
const FOLLOW_GAP = 9;        // metres of bumper gap a following car settles at

// Sharp bends along the route ([a, b] in metres), where opposing traffic would sweep
// past each other mid-turn. Cars take turns through these instead.
function cornerZones(route) {
  const zones = [];
  let cur = null;
  for (let d = 0; d <= route.length; d += 2) {
    const turn = Math.abs(angDiff(route.headingAt(d - 8, 3), route.headingAt(d + 8, 3)));
    if (turn < 0.6) continue;
    if (cur && d - cur.b <= 4) cur.b = d;
    else { cur = { a: d, b: d }; zones.push(cur); }
  }
  // Pad each bend, then merge bends closer than 60 m (S-bends, switchbacks) so they're
  // handled as one unit and neighbouring queues can't lock each other.
  const merged = [];
  for (const z of zones.map((q) => ({ a: q.a - 6, b: q.b + 6 }))) {
    const last = merged[merged.length - 1];
    if (last && z.a - last.b < 60) last.b = z.b; else merged.push(z);
  }
  return merged;
}

// Side streets along the route, from the Directions intersections (each lists the
// bearing of every road meeting there and which ones may legally be entered).
// Junctions near a bend are skipped so turning traffic never mixes with corner turns.
function buildJunctions(route, legs, corners) {
  const out = [];
  let hint = 0;
  for (const s of legs.flatMap((l) => l.steps)) {
    for (const x of s.intersections || []) {
      if (!x.bearings || x.bearings.length < 3) continue;
      const pr = projectNear(route, toXY(x.location, route.ref), hint);
      hint = pr.i;
      const d = pr.d;
      if (pr.dist > 4 || d < 50 || d > route.length - 60) continue;
      if (corners.some((c) => d > c.a - 40 && d < c.b + 40)) continue;
      if (splitInfo(x)) continue;                         // the route leaves the road here: see buildSplits
      if (out.length && d - out[out.length - 1].d < 30) continue;
      const exits = [];
      x.bearings.forEach((b, i) => {
        if (i === x.in || i === x.out || x.entry?.[i] === false) return;
        exits.push({ i, h: b * DEG });
      });
      if (exits.length) out.push({ d, h: route.headingAt(d, 6), exits, busy: new Set() });
    }
  }
  return out;
}

// Where the route leaves the road it's on (a turn at a junction, a freeway exit, a fork):
// in-heading, the route's way out, and the other ways out. null where the route goes straight on.
function splitInfo(x) {
  if (!x.bearings || x.bearings.length < 3 || x.in == null || x.out == null) return null;
  const hIn = x.bearings[x.in] * DEG + Math.PI;            // heading arriving (bearings point away)
  const outH = x.bearings[x.out] * DEG;
  const relOut = angDiff(hIn, outH);
  const others = [];
  x.bearings.forEach((b, i) => { if (i !== x.in && i !== x.out && x.entry?.[i] !== false) others.push({ i, h: b * DEG }); });
  const straightest = Math.min(Infinity, ...others.map((o) => Math.abs(angDiff(hIn, o.h))));
  const turns = Math.abs(relOut) > 0.6;
  const forks = straightest < 0.5 && straightest < Math.abs(relOut) - 0.12;
  if (!turns && !forks) return null;
  return { hIn, outH, inBack: x.bearings[x.in] * DEG, others };
}

// Every split along the route. Traffic decides at each one: only cars already in the right
// lane may follow the route through it; the rest carry straight on (or turn the other way).
function buildSplits(route, legs, corners) {
  const out = [];
  let hint = 0;
  for (const s of legs.flatMap((l) => l.steps)) {
    for (const x of s.intersections || []) {
      const info = splitInfo(x);
      if (!info) continue;
      const pr = projectNear(route, toXY(x.location, route.ref), hint);
      hint = pr.i;
      if (pr.dist > 6 || pr.d < 30 || pr.d > route.length - 30) continue;
      if (out.length && pr.d - out[out.length - 1].d < 20) continue;
      const zone = corners.find((c) => pr.d > c.a - 25 && pr.d < c.b + 25);
      out.push({
        ...info, d: pr.d, xy: toXY(x.location, route.ref),
        // Where each direction's approach leaves the route's own (curving) line.
        endFwd: Math.min(zone ? zone.a : Infinity, pr.d - 8),
        endBack: Math.max(zone ? zone.b : -Infinity, pr.d + 8),
      });
    }
  }
  return out;
}


// Our lane, as metres right of the route line.
const egoSide = (d) => (trip?.lanes ? trip.lanes.ego(d) : LANE);
function placeEgo(route, d) {
  const p = placeOnRoute(route, d, egoSide(d));
  // Point the car along its lane, so lane changes angle the car.
  p.h += Math.atan((egoSide(d + 2) - egoSide(d - 2)) / 4);
  return p;
}

// The route ribbon follows our lane plan (it changes lanes where the car will).
// Also returns where along the drawn line (Mapbox's line-progress, 0…1, measured in
// mercator units like Mapbox does) each route distance falls, so the line can be trimmed
// exactly at the car, wherever the ribbon's length differs from the centre line's.
function ribbonGeometry(route, lanes) {
  const pts = [], ds = [];
  for (let d = 0; d < route.length; d += 1.5) { pts.push(laneXY(route, d, lanes.ego(d))); ds.push(d); }
  pts.push(laneXY(route, route.length, lanes.ego(route.length))); ds.push(route.length);
  const keep = simplifyMask(pts, 0.05);
  const coordinates = [], dAt = [], prog = [];
  let total = 0, prev = null;
  for (let i = 0; i < pts.length; i++) {
    if (!keep[i]) continue;
    const ll = toLL(pts[i][0], pts[i][1], route.ref), m = mapboxgl.MercatorCoordinate.fromLngLat(ll);
    if (prev) total += Math.hypot(m.x - prev.x, m.y - prev.y);
    prev = m;
    coordinates.push(ll); dAt.push(ds[i]); prog.push(total);
  }
  for (let i = 0; i < prog.length; i++) prog[i] /= total || 1;
  return { geometry: { type: 'LineString', coordinates }, dAt, prog };
}

// Fraction of the drawn route line (0…1) at route distance d.
function ribbonProgress(rb, d) {
  const { dAt, prog } = rb;
  if (d <= dAt[0]) return 0;
  if (d >= dAt[dAt.length - 1]) return 1;
  let lo = 0, hi = dAt.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (dAt[mid] <= d) lo = mid; else hi = mid; }
  return prog[lo] + (prog[hi] - prog[lo]) * (d - dAt[lo]) / (dAt[hi] - dAt[lo] || 1);
}

// Keep the route line starting right under the car, every frame (it used to step 10 times
// a second in 0.05 % chunks, which is ~10 m on a long trip, and drifted from the drawn line).
// The line starts just ahead of the car's centre, hidden under the body, so it seems to
// come out from under the car and nothing shows behind it.
const TRIM_AHEAD = 1.2;
function trimRoute() {
  if (!trip?.ribbon || !map.getLayer('route-line')) return;
  const frac = ribbonProgress(trip.ribbon, car.d + TRIM_AHEAD);
  const len = trip.ribbon.dAt[trip.ribbon.dAt.length - 1] || 1;
  if (Math.abs(frac - trip.trim) * len < 0.15) return;
  trip.trim = frac;
  map.setPaintProperty('route-line', 'line-trim-offset', [0, frac]);
  map.setPaintProperty('route-glow', 'line-trim-offset', [0, frac]);
}

// Douglas–Peucker: drop points that sit within `tol` metres of the line through their neighbours.
function simplifyXY(pts, tol) {
  const keep = simplifyMask(pts, tol);
  return pts.filter((_, i) => keep[i]);
}
function simplifyMask(pts, tol) {
  const n = pts.length;
  if (n < 3) return new Uint8Array(n).fill(1);
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-9;
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const dd = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L;
      if (dd > best) { best = dd; bi = i; }
    }
    if (best > tol) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return keep;
}

function laneXY(route, d, side) {
  const p = route.pointAt(d), h = route.headingAt(d, 4.5);
  return [p[0] + Math.cos(h) * side, p[1] - Math.sin(h) * side];
}

// Side streets meeting the route: the curb and sidewalk stop there on that side.
function roadGaps(route, legs) {
  const gaps = [];
  let hint = 0;
  for (const s of legs.flatMap((l) => l.steps)) {
    for (const x of s.intersections || []) {
      if (!x.bearings || x.bearings.length < 3) continue;
      const pr = projectNear(route, toXY(x.location, route.ref), hint);
      hint = pr.i;
      if (pr.dist > 8) continue;
      const h = route.headingAt(pr.d, 6);
      const turning = Math.abs(angDiff(route.headingAt(pr.d - 15, 4), route.headingAt(pr.d + 15, 4))) > 0.5;
      x.bearings.forEach((b, i) => {
        if (i === x.in || i === x.out) return;
        const rel = angDiff(h, b * DEG);
        if (Math.abs(rel) < 0.3 || Math.abs(rel) > Math.PI - 0.3) return;
        const w = turning ? 13 : 9;
        gaps.push({ a: pr.d - w, b: pr.d + w, side: rel > 0 ? 1 : -1 });
      });
    }
  }
  return gaps;
}

// Everything roads.js needs to draw the road, in route metres.
function roadModel(route, lanes, legs, signals) {
  return {
    length: route.length,
    xy: (d, off) => laneXY(route, d, off),
    ll: (p) => toLL(p[0], p[1], route.ref),
    curv: (d) => angDiff(route.headingAt(d - 1.5, 1), route.headingAt(d + 1.5, 1)) / 3,
    edges: lanes.edges, twoWay: lanes.twoWayW, cls: lanes.cls,
    lane: (dir, r, d) => lanes.off(dir, r, d),
    count: lanes.count,
    gaps: roadGaps(route, legs),
    arrows: [], controls: [], medians: [], signStop: SIGN_STOP,
    signals: signals.map((s) => s.d),
    stopAt: STOP_LINE - 2.4,
  };
}

// Green areas near the car, from whichever map is showing (Mapbox Streets online,
// OpenStreetMap / Protomaps offline), for the scenery to plant bushes and grass in.
const GREEN_CLASSES = ['park', 'grass', 'pitch', 'cemetery', 'wood', 'scrub', 'golf_course'];
const GREEN_KINDS = new Set(['park', 'grass', 'garden', 'golf_course', 'cemetery', 'forest', 'wood', 'nature_reserve', 'playground',
  'pitch', 'recreation_ground', 'village_green', 'meadow', 'grassland', 'scrub', 'allotments', 'heath']);
let greenT = 0;
function refreshGreen(dt) {
  if ((greenT -= dt) > 0 || !scenery || !map) return;
  greenT = 2.5;
  let feats = [];
  try {
    if (map.getSource('nd-green')) feats = map.querySourceFeatures('nd-green', { sourceLayer: 'landuse' }).filter((f) => GREEN_CLASSES.includes(f.properties.class));
    else if (map.getSource('offline')) feats = map.querySourceFeatures('offline', { sourceLayer: 'landuse' }).filter((f) => GREEN_KINDS.has(f.properties.kind));
  } catch { return; }
  const polys = [];
  for (const f of feats) {
    const g = f.geometry;
    if (g.type === 'Polygon') polys.push(g.coordinates);
    else if (g.type === 'MultiPolygon') polys.push(...g.coordinates);
  }
  scenery.setGreen(polys);
}

// Redraw the road around the car every ~250 m (it covers 350 m behind to 1.1 km ahead).
let roadShown = false;
function updateRoads(force = false) {
  const src = map?.getSource('nd-road');
  if (!src) return;
  if (!trip?.road) {
    if (roadShown) { src.setData(roadEmpty()); roadShown = false; }
    return;
  }
  if (!force && trip.roadAt != null && Math.abs(car.d - trip.roadAt) < 250) return;
  trip.roadAt = car.d;
  updateMedians(car.d - 350, car.d + 1100);
  src.setData(roadFeatures(trip.road, car.d - 350, car.d + 1100));
  roadShown = true;
}
const pxPerMetre = (lat) => (z) => (512 * 2 ** z) / (40075016.686 * Math.cos(lat * DEG));

const EXIT_LEN = 48;   // metres a turning car drives down the side street before it's recycled

// A turn as its own little path: the car's lane up to the junction, a Bézier sweep
// through it, then the right-hand lane of the side street.
function buildTurn(n, j, ex, left) {
  const r = trip.route, dir = n.dir;
  const side = npcSide(n);
  const back = left ? 3 : 8, fwd = left ? 11 : 8;
  const dA = j.d - dir * back;
  const pts = [];
  for (let dd = n.d; (dA - dd) * dir > 0.5; dd += dir * 2) pts.push(laneXY(r, dd, side));
  const A = laneXY(r, dA, side);
  pts.push(A);
  const approachPts = pts.length;
  const hA = r.headingAt(dA, 3) + (dir === 1 ? 0 : Math.PI);
  const C = r.pointAt(j.d);
  const ux = Math.sin(ex.h), uy = Math.cos(ex.h), nx = Math.cos(ex.h), ny = -Math.sin(ex.h);
  const B = [C[0] + ux * fwd + nx * LANE, C[1] + uy * fwd + ny * LANE];
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]) * 0.5;
  const P1 = [A[0] + Math.sin(hA) * L, A[1] + Math.cos(hA) * L];
  const P2 = [B[0] - ux * L, B[1] - uy * L];
  for (let k = 1; k <= 16; k++) {
    const t = k / 16, u = 1 - t;
    const w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
    pts.push([w0 * A[0] + w1 * P1[0] + w2 * P2[0] + w3 * B[0], w0 * A[1] + w1 * P1[1] + w2 * P2[1] + w3 * B[1]]);
  }
  const arcEnd = pts.length;
  for (let t = fwd + 3; t <= fwd + EXIT_LEN; t += 3) pts.push([C[0] + ux * t + nx * LANE, C[1] + uy * t + ny * LANE]);
  const path = new Route(pts.map((p) => toLL(p[0], p[1], r.ref)));
  const sArc = path.cum[approachPts - 1], sOut = path.cum[arcEnd - 1];
  return {
    j, ex, left, path, s: 0, d0: n.d, sArc, sYield: Math.max(0, sArc - 0.5),
    sLeave: sArc + (sOut - sArc) * 0.8, sClear: sOut + 2,
    limit: trip.limitAt(j.d), committed: !left, cleared: false, wait: 0,
  };
}

// A car leaving the route at a split: its lane up to where the route starts to bend, a
// curve through the junction, then straight down the road it chose. Straight on keeps the
// car's own lane; a turn ends in the right-hand lane of the side street.
function buildSplitPath(n, sp, ex, rel) {
  const r = trip.route, dir = n.dir, side = npcSide(n);
  const straight = Math.abs(rel) < 0.6, left = !straight && rel < 0;
  let dA = dir === 1 ? Math.min(sp.endFwd, sp.d - (left ? 3 : 8)) : Math.max(sp.endBack, sp.d + (left ? 3 : 8));
  if ((dA - n.d) * dir < 0.5) dA = n.d + dir * 0.5;                // already there: turn from here
  const pts = [];
  for (let dd = n.d; (dA - dd) * dir > 0.5; dd += dir * 2) pts.push(laneXY(r, dd, side));
  const A = laneXY(r, dA, side);
  pts.push(A);
  const approachPts = pts.length;
  const hA = r.headingAt(dA, 3) + (dir === 1 ? 0 : Math.PI);
  const C = sp.xy;
  const off = straight ? Math.abs(side) : LANE;
  const fwd = straight ? 12 : left ? 11 : 8;
  const ux = Math.sin(ex.h), uy = Math.cos(ex.h), nx = Math.cos(ex.h), ny = -Math.sin(ex.h);
  const B = [C[0] + ux * fwd + nx * off, C[1] + uy * fwd + ny * off];
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]) * 0.5;
  const P1 = [A[0] + Math.sin(hA) * L, A[1] + Math.cos(hA) * L];
  const P2 = [B[0] - ux * L, B[1] - uy * L];
  for (let k = 1; k <= 16; k++) {
    const t = k / 16, u = 1 - t;
    const w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
    pts.push([w0 * A[0] + w1 * P1[0] + w2 * P2[0] + w3 * B[0], w0 * A[1] + w1 * P1[1] + w2 * P2[1] + w3 * B[1]]);
  }
  const arcEnd = pts.length;
  for (let t = fwd + 3; t <= fwd + EXIT_LEN; t += 3) pts.push([C[0] + ux * t + nx * off, C[1] + uy * t + ny * off]);
  const path = new Route(pts.map((p) => toLL(p[0], p[1], r.ref)));
  const sArc = path.cum[approachPts - 1], sOut = path.cum[arcEnd - 1];
  return {
    j: sp, ex, left, straight, path, s: 0, d0: n.d, sArc, sYield: Math.max(0, sArc - 0.5),
    sLeave: sArc + (sOut - sArc) * 0.8, sClear: sOut + 2,
    limit: trip.limitAt(sp.d), committed: !left && dir === 1, cleared: false, wait: 0,
    key: `${sp.d.toFixed(0)}:${ex.i}:${straight ? n.lane : 'turn'}`,
  };
}

// The ways a car can go at a split, from the lane it's in now: following the route is only
// allowed from the lane on that side, a turn the other way only from the lane on its side.
function splitWays(n, sp) {
  const L = trip.lanes;
  const c = L.count(n.d), lane = Math.min(n.lane, c - 1);
  const hIn = n.dir === 1 ? sp.hIn : sp.outH + Math.PI;            // oncoming cars arrive up our way out
  const edgeOK = (rel) => (rel < 0 ? lane === c - 1 : lane === 0);
  const ways = sp.others.map((e) => ({ ex: e, rel: angDiff(hIn, e.h) }));
  return {
    followOK: edgeOK(angDiff(hIn, n.dir === 1 ? sp.outH : sp.inBack)),
    straight: ways.filter((o) => Math.abs(o.rel) < 0.5),
    turns: L.divided(sp.d) ? [] : ways.filter((o) => Math.abs(o.rel) > 0.75 && Math.abs(o.rel) < 2.3 && edgeOK(o.rel)),
  };
}
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// What a car means to do at a split, decided as it comes within 170 m: null = follow the
// route, else { ex, rel } = leave it there.
function chooseAtSplit(n, sp) {
  const w = splitWays(n, sp);
  if (w.followOK && Math.random() < 0.5) return null;
  const pool = [...w.straight, ...w.straight, ...w.turns];
  return pool.length ? pick(pool) : null;
}

// Checked again just before the split, from the lane the car ended up in: whoever isn't in
// the lane for the way it meant to go goes another way it can from there.
function confirmAtSplit(n, sp, ch) {
  const w = splitWays(n, sp);
  if (!ch) return w.followOK ? null : pick(w.straight) ?? pick(w.turns) ?? null;
  if (Math.abs(ch.rel) < 0.5 || w.turns.some((o) => o.ex === ch.ex)) return ch;
  return pick(w.straight) ?? (w.followOK ? null : pick(w.turns) ?? ch);
}

// Cars only look at traffic that is still on the route itself.
const onRoad = (o) => o.visible && !o.offRoute;

// Should this car take a side street at the junction coming up? Decided once per junction.
function maybeTurn(n) {
  // Splits: decide early (so a car that's going straight doesn't merge toward our turn
  // lane), then leave the route once close.
  let sp = null;
  for (const x of trip.splits || []) {
    const ahead = (x.d - n.d) * n.dir;
    if (ahead >= 0 && ahead <= 170 && (!sp || ahead < (sp.d - n.d) * n.dir)) sp = x;
  }
  if (sp) {
    if (n.plan?.sp !== sp) n.plan = { sp, choice: chooseAtSplit(n, sp) };
    const end = n.dir === 1 ? sp.endFwd : sp.endBack;
    const toEnd = (end - n.d) * n.dir;
    if (toEnd < 30 && !n.plan.sure) { n.plan.sure = true; n.plan.choice = confirmAtSplit(n, sp, n.plan.choice); }
    const ch = n.plan.choice;
    if (!ch) return;
    // Cars on the same way out keep their distance by path (see stepTurning), so no waiting here.
    if (toEnd < 30) n.turn = buildSplitPath(n, sp, ch.ex, ch.rel);
    return;
  }
  for (const j of trip.junctions) {
    const ahead = (j.d - n.d) * n.dir;
    if (ahead < 28 || ahead > 42) continue;
    if (n.seen === j) return;
    n.seen = j;
    if (Math.random() > 0.45 || n.lc < 1 || n.pending != null || trip.lanes.divided(j.d)) return;
    // Turn right only from the right lane, left only from the left lane.
    const c = trip.lanes.count(j.d), lane = Math.min(n.lane, c - 1);
    const hc = j.h + (n.dir === 1 ? 0 : Math.PI);
    const opts = j.exits
      .filter((e) => !j.busy.has(e.i))
      .map((e) => ({ e, rel: angDiff(hc, e.h) }))
      .filter((o) => Math.abs(o.rel) > 0.75 && Math.abs(o.rel) < 2.3)
      .filter((o) => (o.rel < 0 ? lane === c - 1 : lane === 0));
    if (!opts.length) return;
    const o = opts[Math.floor(Math.random() * opts.length)];
    n.turn = buildTurn(n, j, o.e, o.rel < 0);
    j.busy.add(o.e.i);
    return;
  }
}

function endTurn(n) {
  if (!n.turn) return;
  if (!n.turn.key) n.turn.j.busy.delete(n.turn.ex.i);
  n.turn = null;
}

// A left turn crosses the opposing lane, so it waits for a gap. Oncoming cars that are
// themselves waiting to turn left at the same junction yield to route-direction turners.
function leftBlocked(n, j) {
  if (trip.lanes.oneway(j.d)) return false;
  const opp = -n.dir;
  const users = vehicles.npcs.filter((o) => o !== n && onRoad(o) && o.dir === opp);
  if (opp === 1) users.push(car);
  return users.some((u) => {
    const T = u.turn;
    if (n.dir === 1 && T && T.j === j && T.left && !T.committed) return false;
    const toCenter = (j.d - u.d) * opp;
    if (toCenter < -9) return false;
    if (toCenter < 8) return true;
    return u.v > 0.3 && toCenter - 9 < brakeDist(u.v) + u.v * 2 + 12;
  });
}

// Once a left turner has committed, opposing traffic holds at its stop line until it's across.
function turnLimit(u) {
  let lim = Infinity;
  for (const t of vehicles.npcs) {
    const T = t.turn;
    if (!t.visible || !T || !T.left || !T.committed || T.cleared || t.dir === u.dir || trip.lanes.oneway(T.j.d)) continue;
    const toLine = (T.j.d - u.d) * u.dir - 9;
    if (toLine >= -0.5 && toLine < 60) lim = Math.min(lim, stopFor(toLine));
  }
  return lim;
}

// Speed that stops a car `dist` metres ahead (0 when it's at the line).
const stopFor = (dist) => (dist < 0.5 ? 0 : Math.sqrt(2 * 3 * dist));

const STOP_LINE = 13;   // metres before a signalled intersection's centre (where a stopped car's centre is)
// The next traffic signal ahead of a car at d heading dir (+1 along the route, −1 against).
function nextSignal(d, dir) {
  const sigs = trip?.signals;
  if (!sigs?.length) return null;
  if (dir === 1) { for (const s of sigs) if (s.d - STOP_LINE - d > -1) return s; }
  else for (let i = sigs.length - 1; i >= 0; i--) if (d - (sigs[i].d + STOP_LINE) > -1) return sigs[i];
  return null;
}
// Speed that stops a car at a red (or an amber it can still stop for) light.
function signalLimit(d, v, dir) {
  const s = nextSignal(d, dir);
  if (!s) return Infinity;
  const toLine = dir === 1 ? s.d - STOP_LINE - d : d - (s.d + STOP_LINE);
  if (toLine > 140) return Infinity;
  const ph = signalPhase(s, sceneClock);
  if (ph === 'g') return Infinity;
  const brakeDist = (v * v) / (2 * (ph === 'a' ? 3.2 : 6));
  if (toLine < brakeDist - 0.5) return Infinity;   // too close to stop safely: go through
  return stopFor(Math.max(0, toLine - 0.5));
}
// Speed for following a leader whose rear bumper is `gap` metres ahead.
// Never faster than lets us stop (at a comfortable 3 m/s²) short of a leader that brakes hard.
const followSpeed = (leaderV, gap) => Math.max(0, Math.min(leaderV + (gap - flow.gap) * 0.45, Math.sqrt(leaderV * leaderV + 6 * Math.max(0, gap - 3))));
const followRange = (v) => Math.max(40, (v * v) / 5 + 15);

// Corner right-of-way. Each bend has an entry line per direction, 4 m before it. When a
// car reaches its decision point (close enough that it must commit or start braking) it
// either commits, which is final until it has cleared the bend, or waits at the line.
//   · Cars heading with the route (ego + same-direction traffic) wait only while an
//     oncoming car is committed to that bend.
//   · Oncoming cars also wait while anything heading with the route is in the bend or
//     within 40 m of it, so exactly one side goes and the rules can't deadlock.
// Commitment is a stored flag rather than inferred from position, so a car that
// overshoots its line while braking (large frames, fast-forward) keeps waiting.
const withEntry = (z) => z.a - 4;      // entry line for cars heading with the route (d increasing)
const oncomingEntry = (z) => z.b + 4;  // entry line for oncoming cars (d decreasing)
const brakeDist = (v) => (v * v) / (2 * 3.5);
const commitDist = (v) => brakeDist(v) + v * 0.4 + 1;

// Index of the next bend this car hasn't cleared yet, or -1.
function nextCorner(d, dir) {
  const cs = trip.corners;
  if (dir === 1) { for (let i = 0; i < cs.length; i++) if (cs[i].b + 2 > d) return i; }
  else { for (let i = cs.length - 1; i >= 0; i--) if (cs[i].a - 2 < d) return i; }
  return -1;
}

function cornerLimit(u) {
  const i = nextCorner(u.d, u.dir);
  if (u.commit !== i) u.commit = -1;          // cleared the bend it had committed to
  if (i < 0 || u.commit === i) return Infinity;
  const z = trip.corners[i];
  const toLine = u.dir === 1 ? withEntry(z) - u.d : u.d - oncomingEntry(z);
  if (toLine > 60) return Infinity;
  let blocked;
  if (u.dir === 1) {
    blocked = vehicles.npcs.some((o) => onRoad(o) && o.dir === -1 && o.commit === i);
  } else {
    const near = (x) => x > z.a - 40 && x < z.b + 2;
    blocked = near(car.d) || car.commit === i ||
      vehicles.npcs.some((o) => onRoad(o) && o.dir === 1 && (near(o.d) || o.commit === i));
  }
  if (blocked) return stopFor(toLine);
  if (toLine <= commitDist(u.v)) u.commit = i;
  return Infinity;
}

// Traffic never appears inside a bend or just before one (it would be committed from
// the start and could meet turning traffic mid-corner).
// Nor next to a junction where another car is mid-turn.
const badSpawnSpot = (d, dir) => trip.corners.some((c) =>
  (dir === -1 ? d > c.a - 2 && d < c.b + 25 : d > c.a - 25 && d < c.b + 2)) ||
  vehicles.npcs.some((o) => o.visible && o.turn && !o.turn.cleared && Math.abs(d - o.turn.j.d) < 30);

// Which lanes a car occupies at route distance d (both while it changes lanes).
function lanesOf(n, d) {
  const c = Math.min(trip.lanes.count(d), trip.lanes.count(d + 18 * n.dir));
  const a = Math.min(n.lane, c - 1), b = n.lc < 1 ? Math.min(n.from, c - 1) : a;
  return [Math.min(a, b), Math.max(a, b)];
}
const overlaps = (a, b) => a[0] <= b[1] && b[0] <= a[1];
// Lanes our own car holds now (and is about to move into).
const egoLanes = (d = car.d) => {
  if (!trip.lanes) return [0, 0];
  const [lo, hi] = trip.lanes.egoSpan(d - 20, d + 30), c = trip.lanes.count(d + 18);
  return [Math.min(lo, c - 1), Math.min(hi, c - 1)];
};

// Metres right of the route line for this car, easing across while it changes lanes.
function npcSide(n, d = n.d) {
  const L = trip.lanes;
  const to = L.off(n.dir, n.lane, d);
  if (n.lc >= 1) return to;
  const from = L.off(n.dir, n.from, d), t = n.lc * n.lc * (3 - 2 * n.lc);
  return from + (to - from) * t;
}

// Pick which way a car drives and in which lane. Oncoming traffic only where the road is
// two-way all the way to us; on freeways and one-way streets everyone goes our way.
function chooseRole(n, d) {
  const L = trip.lanes;
  const oncoming = vehicles.npcs.filter((o) => o !== n && o.visible && o.dir === -1).length;
  n.dir = L.twoWay(car.d - 10, d + 10) && oncoming < flow.oncoming && Math.random() < 0.5 ? -1 : 1;
  n.lane = Math.floor(Math.random() * L.count(d));
  n.from = n.lane; n.lc = 1; n.pending = null; n.blink = null; n.lcT = 1 + Math.random() * 2;
}

function placeNPC(n, d) {
  endTurn(n);
  n.plan = null;
  n.offRoute = false;
  n.seen = null;
  // Nudge forward until there's room in its lane; if there's none, try again shortly.
  let ok = false;
  const room = clamp(flow.spacing * 0.85, 9, 18);   // closer together in heavy traffic
  for (let tries = 0; tries < 8 && !ok; tries++) {
    const mine = lanesOf(n, d);
    const clash = vehicles.npcs.some((o) => o !== n && o.visible && Math.abs(o.d - d) < room && (o.dir !== n.dir || overlaps(mine, lanesOf(o, o.d)))) ||
      (n.dir === 1 && Math.abs(d - car.d) < 25 && overlaps(mine, egoLanes())) ||
      (n.dir === 1 && perceivedLane(d, mine));
    ok = !clash && !badSpawnSpot(d, n.dir);
    if (!ok) d += clamp(flow.spacing, 10, 20);
  }
  if (!trip || !ok || d < 2 || d > trip.route.length - 15) { n.visible = false; n.retry = 1.5; return; }
  n.d = d;
  n.commit = -1;
  n.wait = 0;
  // Nobody speeds: the right lane cruises a little under the limit, the others at it.
  n.k = n.lane === 0 ? 0.86 + Math.random() * 0.09 : 0.93 + Math.random() * 0.07;
  n.v = Math.min(plannedSpeed(trip, d, n.dir, npcMul(n, d)) * 0.85, followLimit(n, d), signalLimit(d, 0, n.dir));
  n.signDone = null; n.signWait = 0;
  n.life = 150 + Math.random() * 300;
  n.prevSide = null;
  n.visible = true;
}

// Put a car back into play somewhere ahead, out of sight, as a different car.
function respawn(n) {
  if (vehicles.npcs.indexOf(n) >= flow.count) { endTurn(n); n.visible = false; n.retry = 2; return; }   // traffic thinned out
  const d = car.d + 170 + Math.random() * 240;
  restyle(n);
  chooseRole(n, d);
  placeNPC(n, d);
}

function spawnTraffic() {
  for (const n of vehicles.npcs) { endTurn(n); n.visible = false; }
  if (!traffic || !trip) return;
  // Spread the cars out at the current traffic's spacing (per lane), the rest stay parked.
  const step = clamp(flow.spacing / Math.max(1, trip.lanes.count(car.d)), 9, 60);
  vehicles.npcs.forEach((n, i) => {
    if (i >= flow.count) { n.retry = 1 + Math.random() * 3; return; }
    const d = car.d + 30 + i * step + Math.random() * step * 0.4;
    chooseRole(n, d);
    placeNPC(n, d);
  });
}

// Slowest speed needed to keep FOLLOW_GAP behind whatever is ahead in this car's lane(s).
// Also remembers that leader, for lane-change decisions.
function followLimit(n, d) {
  let lim = Infinity, best = Infinity;
  n.lead = null;
  const consider = (od, ov, olen, olanes) => {
    const ahead = (od - d) * n.dir;
    if (ahead <= 0 || ahead > 140 || !overlaps(lanesOf(n, od), olanes)) return;
    const gap = ahead - (olen + (n.car?.length ?? 4.7)) / 2 - 0.3;
    if (gap < best) { best = gap; n.lead = { gap, v: ov }; }
    if (gap > 0 && gap < followRange(n.v)) lim = Math.min(lim, followSpeed(ov, gap));
    else if (gap <= 0) lim = Math.min(lim, Math.max(0, ov - 2.5));   // side by side as lanes merge: drop back
  };
  for (const o of vehicles.npcs) {
    if (o === n || !onRoad(o) || o.dir !== n.dir) continue;
    consider(o.d, o.v, o.car?.length ?? 4.7, lanesOf(o, o.d));
  }
  if (n.dir === 1) consider(car.d, car.v, vehicles.ego?.length ?? 5, egoLanes());
  return lim;
}

// Is there room to move into lane t? Needs a gap ahead and behind that grows with the
// closing speed, and our car counts too.
function laneClear(n, t) {
  const want = [t, t];
  const ok = (od, ov, olen, olanes) => {
    if (!overlaps(want, olanes)) return true;
    const rel = (od - n.d) * n.dir;
    const gap = Math.abs(rel) - (olen + (n.car?.length ?? 4.7)) / 2;
    return rel > 0 ? gap > 7 + Math.max(0, n.v - ov) * 2 : gap > 8 + Math.max(0, ov - n.v) * 2.5;
  };
  for (const o of vehicles.npcs) {
    if (o === n || !onRoad(o) || o.dir !== n.dir) continue;
    if (!ok(o.d, o.v, o.car?.length ?? 4.7, lanesOf(o, o.d))) return false;
  }
  return n.dir !== 1 || ok(car.d, car.v, vehicles.ego?.length ?? 5, egoLanes());
}

// Lane discipline: merge before a lane ends, pass slower cars on the left, and keep right
// again afterwards. Always signal first, and never change lanes near lights or junctions.
function stepLanes(n, dt) {
  const L = trip.lanes;
  // Still in the wrong lane close to a turn or a lane drop: ease off until there's a gap.
  const c0 = L.count(n.d);
  // How far ahead this car's road is the route's: a car leaving at a split doesn't care
  // what the route's lanes do after it.
  const sp = n.plan?.sp, spAhead = sp ? (sp.d - n.d) * n.dir : Infinity;
  const leaving = sp && n.plan.choice && spAhead > 0;
  const reach = (a) => (leaving ? Math.min(a, Math.max(0, spAhead - 6)) : a);
  const squeeze = Math.min(n.lane, c0 - 1) > Math.min(L.count(n.d + reach(45) * n.dir), L.count(n.d + reach(25) * n.dir)) - 1;
  n.yield = squeeze && n.lc >= 1;
  if (n.lc < 1) {
    n.lc = Math.min(1, n.lc + dt / 3.2);
    if (n.lc >= 1) { n.from = n.lane; n.blink = null; n.lcT = 7 + Math.random() * 9; }
    return;
  }
  if (n.pending != null) {
    n.pendT -= dt;
    if (n.pendT > 0) return;
    const t = n.pending;
    n.pending = null;
    if (laneClear(n, t)) { n.from = n.lane; n.lane = t; n.lc = 0; } else { n.blink = null; n.lcT = 1; }
    return;
  }
  const c = L.count(n.d);
  if (n.lane > c - 1) n.lane = n.from = c - 1;
  n.lcT -= dt;
  if (n.lcT > 0 || (n.v < 4 && !n.yield) || c < 2) return;
  n.lcT = 0.7 + Math.random() * 0.8;
  const near = (x) => Math.abs(x - n.d) < 45;
  if (trip.junctions.some((j) => near(j.d)) || trip.signals.some((sg) => near(sg.d)) || trip.corners.some((z) => n.d > z.a - 30 && n.d < z.b + 10)) return;
  if (sp && !n.plan.choice && spAhead > 0) return;                  // following the route through a split: stay in lane
  let cAhead = c;
  for (let a = 25; a <= 160; a += 27) cAhead = Math.min(cAhead, L.count(n.d + reach(a) * n.dir));
  let want = null;
  if (n.lane > cAhead - 1) want = n.lane - 1;                                   // our lane ends ahead
  else if (n.lead && n.lead.gap < 32 && n.lead.v < plannedSpeed(trip, n.d, n.dir, n.k) - 2 && n.lane < Math.min(c, cAhead) - 1) want = n.lane + 1;   // pass on the left
  else if (n.lane > 0 && Math.random() < 0.1) want = n.lane - 1;            // keep right
  if (want == null || !laneClear(n, want)) return;
  if (want < n.lane) {
    // Only move back right if that lane isn't slower just ahead.
    const slow = vehicles.npcs.some((o) => o !== n && onRoad(o) && o.dir === n.dir && overlaps([want, want], lanesOf(o, o.d)) &&
      (o.d - n.d) * n.dir > 0 && (o.d - n.d) * n.dir < 60 && o.v < n.v - 1);
    if (slow && n.lane <= cAhead - 1) return;
  }
  n.pending = want;
  n.pendT = 1.3;
  n.blink = want > n.lane ? 'L' : 'R';
}

function stepTurning(n, dt) {
  const T = n.turn;
  n.blink = T.s < T.sLeave + 4 && !T.straight ? (T.left ? 'L' : 'R') : null;
  let target = plannedSpeed({ route: T.path, limitAt: () => T.limit }, T.s, 1, n.k);
  if (T.s < T.sLeave) target = Math.min(target, followLimit(n, n.d));
  const crossing = T.key && n.dir === -1;            // oncoming car cutting across where we turn
  if (crossing) n.commit = -1;                       // not taking the route's bend: nobody waits for it
  if (T.s < T.sArc) target = Math.min(target, crossing ? Infinity : cornerLimit(n), signalLimit(n.d, n.v, n.dir));
  if (T.key) {
    // Cars leaving the same way in the same lane: keep a gap once they're off the route.
    for (const o of vehicles.npcs) {
      const U = o.turn;
      if (o === n || !o.visible || !U || U.key !== T.key) continue;
      const ahead = (U.s - U.sArc) - (T.s - T.sArc);
      if (ahead <= 0) continue;
      const gap = ahead - ((o.car?.length ?? 4.7) + (n.car?.length ?? 4.7)) / 2 - 0.3;
      target = Math.min(target, gap > 0 ? followSpeed(o.v, gap) : 0);
    }
  }
  if (!T.committed) {
    const toYield = T.sYield - T.s;
    const egoNear = crossing && car.d > T.j.d - 35 && car.d < T.j.d + 14;   // we're at or in the junction
    if (egoNear || (T.left && leftBlocked(n, T.j))) target = Math.min(target, stopFor(toYield));
    else if (toYield <= commitDist(n.v)) T.committed = true;
  }
  const before = n.v;
  n.v = approach(n.v, target, dt, 2.0, 3.5);
  n.braking = n.v < before - 0.01 || n.v < 0.1;
  T.wait = n.v < 0.05 ? T.wait + dt : 0;
  T.s += n.v * dt;
  if (T.s >= T.sClear) T.cleared = true;

  if (!T.committed && T.wait > 10) {
    // Waited too long for a gap: give up and carry straight on along the route.
    n.seen = T.j;
    if (n.plan?.sp === T.j) n.plan.choice = pick(splitWays(n, T.j).straight) ?? null;   // go straight instead
    endTurn(n);
    return false;
  }
  // Through the bend the car moves sideways, so it gains little ground along the route:
  // followers keep their distance until it's properly out of the lane.
  if (T.s < T.sLeave) n.d = T.d0 + n.dir * (T.s < T.sArc ? T.s : T.sArc + (T.s - T.sArc) * 0.35);
  else if (!n.offRoute) { n.offRoute = true; n.commit = -1; }
  if (T.s >= T.path.length - 0.5) { respawn(n); return true; }

  const p = T.path.pointAt(T.s);
  n.ll = toLL(p[0], p[1], T.path.ref);
  n.h = T.path.headingAt(T.s, 2);
  return true;
}

function stepTraffic(dt) {
  if (!trip) return;
  const r = trip.route;
  const lights = LIGHTING[preset].lights;
  for (const n of vehicles.npcs) {
    if (!n.visible) {
      if (traffic && (n.retry = (n.retry ?? 1) - dt) <= 0) respawn(n);
      continue;
    }
    if (!n.turn) maybeTurn(n);
    if (n.turn && stepTurning(n, dt)) {
      if (n.visible) n.car?.update({ dist: n.v * dt, brake: n.braking, lights, blink: n.blink });
      continue;
    }
    if (!n.turn && n.blink && n.pending == null && n.lc >= 1) n.blink = null;
    stepLanes(n, dt);

    let target = plannedSpeed(trip, n.d, n.dir, npcMul(n, n.d));
    target = Math.min(target, followLimit(n, n.d), cornerLimit(n), turnLimit(n), signalLimit(n.d, n.v, n.dir), signLimit(n, dt));
    if (n.yield) target = Math.min(target, plannedSpeed(trip, n.d, n.dir, 0.6));

    const before = n.v;
    n.v = approach(n.v, target, dt, 2.0, 3.5);
    n.braking = n.v < before - 0.01 || n.v < 0.1;
    n.d += n.dir * n.v * dt;
    n.life -= n.v * dt;
    n.wait = n.v < 0.05 ? (n.wait || 0) + dt : 0;

    if (n.dir === 1) {
      const ahead = n.d - car.d;
      if (n.d >= r.length - 12 || ahead < -25 || (n.life <= 0 && ahead > 140)) respawn(n);
      else if (perceivedLane(n.d, lanesOf(n, n.d))) respawn(n);   // the real car openpilot sees is there
    } else if (n.d <= 3 || n.d < car.d - 40 || n.wait > 15 || trip.lanes.oneway(n.d - 20)) {
      respawn(n);   // (an oncoming car never drives on into a one-way stretch)
    }
    if (!n.visible) continue;

    const side = npcSide(n);
    const p = placeOnRoute(r, n.d, side);
    n.ll = p.ll;
    // Face along the car's actual path, so lane changes angle the car.
    const ds = n.v * dt, dSide = n.prevSide == null ? 0 : side - n.prevSide;
    n.prevSide = side;
    n.h = (n.dir === 1 ? p.h : p.h + Math.PI) + (ds > 0.01 ? Math.atan2(dSide * n.dir, ds) : 0);
    n.car?.update({ dist: ds, brake: n.braking, lights, blink: n.blink });
  }
}

/* ───────────────────────── traffic density (live traffic → how many cars) ───────────────────────── */
// Speed multiplier for a traffic car: its own temperament times how fast traffic is moving
// there. Mapbox's congestion data is for our direction only, so oncoming cars ignore it.
const npcMul = (n, d) => n.k * (n.dir === 1 ? trip.flowAt(d) : 1);

// Every 2 s: how congested the road around us is → how many cars, how far apart, how close
// they follow. Route annotations first, then the live traffic tiles near the car.
let flowT = 0;
function updateFlow(dt) {
  if (!trip?.lanes || (flowT -= dt) > 0) return;
  flowT = 2;
  let c = congestionAhead({ cum: trip.route.cum, cong: trip.cong, congNum: trip.congNum }, car.d);
  flow.source = c == null ? 'none' : 'route';
  if (c == null) { c = tileCongestion(); if (c != null) flow.source = 'tiles'; }
  const L = trip.lanes, n = L.count(car.d), two = L.twoWay(car.d - 30, car.d + 150);
  const want = densityFor({ congestion: c, lanes: n + (two ? Math.min(n, 2) * 0.6 : 0), maxCars: Q().cars });
  flow.congestion = c; flow.level = levelName(c);
  flow.spacing = lerp(flow.spacing, want.spacing, dt === 0 ? 1 : 0.5);
  flow.gap = lerp(flow.gap, want.gap, dt === 0 ? 1 : 0.5);
  flow.count = want.count;
  flow.oncoming = two ? Math.max(1, Math.round(want.count * 0.3)) : 0;
}

// Congestion near the car from the mapbox-traffic-v1 tiles the map already loads (the same
// data as the red/amber traffic lines), weighted toward the closest roads.
function tileCongestion() {
  if (!map?.getSource('traffic')) return null;
  let feats;
  try { feats = map.querySourceFeatures('traffic', { sourceLayer: 'traffic' }); } catch { return null; }
  let sum = 0, w = 0;
  for (const f of feats) {
    const v = LEVEL_VALUE[f.properties.congestion];
    if (v == null) continue;
    const g = f.geometry;
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const ln of lines) for (const pt of ln) {
      const [x, y] = toXY(pt, car.ll), dd = x * x + y * y;
      if (dd < 250 * 250) { const k = 1 / (1 + dd / 2500); sum += v * k; w += k; }
    }
  }
  return w > 0.5 ? sum / w : null;
}

/* ───────────────────────── stop and yield signs ───────────────────────── */
// Directions marks stop and yield signs on our approach. Traffic heading our way (and our
// simulated car) stops fully at a stop line, waits a moment, then goes; at a yield line it
// slows right down.
function signLimit(u, dt) {
  if (u.dir !== 1 || !trip?.controls?.length || (u === car && driveMode !== 'sim')) return Infinity;
  const len = (u === car ? vehicles.ego?.length : u.car?.length) ?? 4.7;
  for (const c of trip.controls) {
    if (c.kind === 'rail' || u.signDone === c.d) continue;
    const toLine = c.d - SIGN_STOP - len / 2 - 0.3 - u.d;
    if (toLine < -2) continue;
    if (toLine > 60) break;
    if (c.kind === 'yield') {
      if (toLine < 0.5) { u.signDone = c.d; continue; }
      return Math.sqrt(4.5 * 4.5 + 2 * 2.5 * toLine);
    }
    if (toLine < 1.2 && u.v < 0.25) {
      u.signWait = (u.signWait || 0) + dt;
      if (u.signWait > 1.4) { u.signDone = c.d; u.signWait = 0; continue; }
      return 0;
    }
    return stopFor(Math.max(0, toLine));
  }
  return Infinity;
}

// 3D stop / yield signs on the right-hand curb, just before each line.
function signList() {
  if (!trip?.controls) return [];
  return trip.controls.filter((c) => c.kind !== 'rail').map((c) => {
    const d = Math.max(0, c.d - SIGN_STOP - 0.8);
    const p = placeOnRoute(trip.route, d, roadside(trip.road, d, 1).edge + 0.75);
    return { ll: p.ll, h: p.h, kind: c.kind };
  });
}

/* ───────────────────────── medians (from the map's road data) ───────────────────────── */
// Divided roads are mapped as two one-way roads with the same name. Where the other half
// runs the opposite way just left of us, the space between is drawn as a median.
function updateMedians(d0, d1) {
  if (!trip || !map?.getSource('nd-green')) return;
  const r = trip.route, L = trip.lanes;
  const names = new Set();
  trip.steps.forEach((s, i) => {
    const end = trip.steps[i + 1]?.d ?? r.length;
    if (end > d0 && s.d < d1 && trip.stepNames?.[i] && L.oneway(clamp((s.d + end) / 2, 0, r.length))) names.add(trip.stepNames[i]);
  });
  if (!names.size) return;
  let feats;
  try { feats = map.querySourceFeatures('nd-green', { sourceLayer: 'road', filter: ['==', ['get', 'oneway'], 'true'] }); } catch { return; }
  const samples = [];
  const from = r.index(Math.max(0, d0));
  for (const f of feats) {
    if (!names.has(f.properties.name)) continue;
    const half = roadWidth(f.properties.class || '', true) / 2;
    if (!half) continue;
    const g = f.geometry;
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const ln of lines) for (let i = 1; i < ln.length; i++) {
      const a = toXY(ln[i - 1], r.ref), b = toXY(ln[i], r.ref);
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]), dir = Math.atan2(b[0] - a[0], b[1] - a[1]);
      for (let t = 0; t <= segLen; t += 8) {
        const p = [a[0] + (b[0] - a[0]) * (t / (segLen || 1)), a[1] + (b[1] - a[1]) * (t / (segLen || 1))];
        const pr = projectNear(r, p, from);
        if (pr.dist > 40 || pr.d < d0 || pr.d > d1 || !L.oneway(pr.d)) continue;
        const h = r.headingAt(pr.d, 4);
        if (Math.abs(angDiff(h, dir)) < 2.6) continue;           // not the opposite carriageway
        const q = r.pointAt(pr.d);
        samples.push({ d: pr.d, off: (p[0] - q[0]) * Math.cos(h) - (p[1] - q[1]) * Math.sin(h), half });
      }
    }
  }
  const found = medianRuns(samples, (d) => L.edges(d)[0]);
  trip.medians = [...trip.medians.filter((m) => m.b < d0 || m.a > d1), ...found].sort((x, y) => x.a - y.a);
  trip.road.medians = trip.medians;
}

/* ───────────────────────── real perception (comma / openpilot) ───────────────────────── */
// A simulated car never sits in our lane ahead while openpilot is watching it: that's
// where the real car it sees (or the empty road) is.
function perceivedLane(d, lanes) {
  if (!feed.latest() || !trip?.lanes) return false;
  const ahead = d - car.d;
  return ahead > -6 && ahead < 160 && overlaps(lanes, egoLanes());
}

// Cars openpilot actually sees, in one consistent "sensed" look: a silver sedan (with a cyan
// ring for the ones it follows), so they read differently from the simulated traffic.
const tracked = [];
// The cyan ring marks the cars openpilot follows (leads); radar cars in the next lanes go without.
function makeTracked(ringed = true) {
  const v = buildVehicle('midsize-sedan', { color: 'silver' });
  if (ringed) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.55, 2.8, 48),
      new THREE.MeshBasicMaterial({ color: 0x35d0ff, transparent: true, opacity: 0.85, depthWrite: false }));
    ring.position.z = 0.04;
    ring.scale.set(0.62, 1.12, 1);
    v.object.add(ring);
  }
  v.object.visible = false;
  addWetFx(v);
  vehicleLayer.scene.add(v.object);
  const t = { car: v, ahead: 0, side: 0, v: 0, visible: false, ll: car.ll.slice(), h: 0, id: null, miss: 0 };
  tracked.push(t);
  return t;
}
const leadSlots = [], sideSlots = [];
const SIDE_SLOTS = 6;
/* openpilot's lane lines and road edges, drawn on the road in the car's own frame.
   Cyan like openpilot's cars, fading with openpilot's confidence; road edges in soft red.
   They're drawn under every car (cars paint over them) and never hide the map's road. */
const OP_CAM_AHEAD = 1.0;   // the comma sits about a metre ahead of the car's centre
const OP_MAX_PTS = 40;
let opPose = null;   // where the car was when openpilot's latest lines came in
let opLines = null, opFrameT = 0, opGlow = 0, opPathK = 0, opLongK = 0, opHue = 0;
// A soft across-the-ribbon fade (alpha map, read from the green channel): `core` is the
// share of the width that stays fully opaque.
function softEdge(core) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 1;
  const g = c.getContext('2d'), img = g.createImageData(64, 1);
  for (let i = 0; i < 64; i++) {
    const u = Math.abs(i / 63 * 2 - 1), k = u <= core ? 1 : Math.max(0, 1 - (u - core) / (1 - core));
    const v = Math.round(255 * k * k * (3 - 2 * k));
    img.data.set([v, v, v, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
const OP_PLAIN = new THREE.Color(0x35d0ff), OP_BRIGHT = new THREE.Color(0xc8f6ff);
function makeOpLines() {
  const group = new THREE.Group();
  const glowMap = softEdge(0), pathMap = softEdge(0.7);
  const make = (color, width, { order = -1, additive = false, alphaMap = null } = {}) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(OP_MAX_PTS * 2 * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(OP_MAX_PTS * 2 * 4), 4));
    const uv = new Float32Array(OP_MAX_PTS * 2 * 2);
    for (let i = 0; i < OP_MAX_PTS; i++) { uv[i * 4] = 0; uv[i * 4 + 2] = 1; uv[i * 4 + 1] = uv[i * 4 + 3] = 0.5; }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const idx = [];
    for (let i = 0; i < OP_MAX_PTS - 1; i++) { const a = 2 * i; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color, vertexColors: true, transparent: true, depthTest: false, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false, alphaMap,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.userData.width = width;
    group.add(mesh);
    return mesh;
  };
  return {
    group,
    path: make(0xffffff, 1.6, { order: -3, alphaMap: pathMap }),               // where openpilot will drive
    glows: [0, 1, 2, 3].map(() => make(0x35d0ff, 1.3, { order: -2, additive: true, alphaMap: glowMap })),
    lanes: [0, 1, 2, 3].map(() => make(0x35d0ff, 0.2)),
    edges: [0, 1].map(() => make(0xff6b5a, 0.16)),
  };
}
// Ground height (relative to under our car) at a point `ahead` m forward and `right` m right
// of the comma, so lines lie on hills and slopes instead of floating off them.
function opGround(ahead, right, zCar) {
  if (!terrainOn) return 0;
  const f = ahead + OP_CAM_AHEAD, h = car.heading;
  const ll = toLL(Math.sin(h) * f + Math.cos(h) * right, Math.cos(h) * f - Math.sin(h) * right, car.ll);
  const z = groundAt(ll, NaN);
  return Number.isFinite(z) ? z - zCar : 0;
}
// Lines fade in just ahead of the comma and out far away.
const lineFade = (ahead) => clamp(ahead / 3, 0, 1) * clamp((100 - ahead) / 35, 0, 1);
// Fill one line's ribbon from openpilot's [ahead, right] points; alpha 0 hides it.
function setOpLine(mesh, pts, alpha, fade = lineFade) {
  if (!pts || pts.length < 2 || alpha <= 0.02) { mesh.visible = false; return; }
  const n = Math.min(pts.length, OP_MAX_PTS), strip = ribbonStrip(pts.slice(0, n), mesh.userData.width);
  const pos = mesh.geometry.attributes.position.array, col = mesh.geometry.attributes.color.array;
  const zCar = groundAt(car.ll, 0);
  let z = 0;
  for (let i = 0; i < n * 2; i++) {
    const ahead = pts[i >> 1][0];
    if (!(i & 1)) z = opGround(ahead, pts[i >> 1][1], zCar);
    pos[i * 3] = strip[i * 2];
    pos[i * 3 + 1] = strip[i * 2 + 1] + OP_CAM_AHEAD;
    pos[i * 3 + 2] = z + 0.06;
    col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = 1;
    col[i * 4 + 3] = alpha * fade(ahead);
  }
  mesh.geometry.attributes.position.needsUpdate = true;
  mesh.geometry.attributes.color.needsUpdate = true;
  mesh.geometry.setDrawRange(0, (n - 1) * 6);
  mesh.visible = true;
}
const OP_PATH_CARS = 4;   // with no car ahead, the path reaches this many car lengths past our bumper
// Where openpilot's path should run, in metres ahead of the comma: from our front bumper to
// the car ahead (when there is one), or OP_PATH_CARS car lengths.
function opPathSpan(f) {
  const len = vehicles.ego?.length ?? 4.6, from = len / 2 - OP_CAM_AHEAD + 0.2;
  const lead = f.leads.filter((l) => l.prob >= 0.2).reduce((m, l) => (!m || l.dRel < m.dRel ? l : m), null);
  const to = lead ? len / 2 + lead.dRel - OP_CAM_AHEAD - 1 : from + OP_PATH_CARS * len;
  return [from, Math.min(to, 100)];
}
const pathColor = new THREE.Color(), speedColor = new THREE.Color();
function updateOpLines(f, dt) {
  if (!opLines && vehicleLayer.scene) { opLines = makeOpLines(); vehicleLayer.scene.add(opLines.group); }
  if (!opLines) return;
  if (!f || !settings.opLines) { opLines.group.visible = false; opFrameT = 0; opGlow = opPathK = 0; return; }
  opLines.group.visible = true;

  // Lane keeping (openpilot steering): the lane lines glow. Eased so it doesn't flicker.
  opGlow = lerp(opGlow, f.lat === true ? 1 : 0, ease(5, dt));
  opLines.lanes.forEach((m, i) => {
    m.material.color.copy(OP_PLAIN).lerp(OP_BRIGHT, opGlow);
    const g = opLines.glows[i];
    g.material.opacity = opGlow * 0.75;
    g.visible = m.visible && opGlow > 0.02;
  });

  // The path: coloured by our speed while openpilot controls it (red stopped → green at
  // 35 mph), plain white otherwise. While navigating the route line is the path, so it
  // shows on top of it only while openpilot drives the speed.
  const long = f.long === true;
  const showPath = !!f.path && (long || !trip);
  opPathK = lerp(opPathK, showPath ? 1 : 0, ease(4, dt));
  opLongK = lerp(opLongK, long ? 1 : 0, ease(4, dt));
  opHue = lerp(opHue, speedHue(f.vEgo ?? car.v), ease(3, dt));
  speedColor.setHSL(opHue / 360, 0.95, 0.55);
  pathColor.setRGB(1, 1, 1).lerp(speedColor, opLongK);
  opLines.path.material.color.copy(pathColor);
  opLines.path.material.opacity = opPathK * (0.35 + 0.5 * opLongK);

  if (f.t === opFrameT) return;   // new data comes 10 times a second
  opFrameT = f.t;
  opPose = { ll: car.ll.slice(), h: car.heading, z: groundAt(car.ll, 0) };
  opLines.lanes.forEach((m, i) => {
    const l = f.laneLines?.[i];
    // like openpilot's own screen: as opaque as it is confident (a faint line is still a line)
    const a = l && l.prob >= 0.05 ? 0.25 + clamp(l.prob, 0, 1) * 0.65 : 0;
    setOpLine(m, l?.pts, a);
    setOpLine(opLines.glows[i], l?.pts, a);
    opLines.glows[i].visible = m.visible && opGlow > 0.02;
  });
  opLines.edges.forEach((m, i) => {
    const e = f.roadEdges?.[i];
    setOpLine(m, e?.pts, e ? clamp(1.1 - e.std, 0.15, 0.7) : 0);
  });
  const [from, to] = opPathSpan(f);
  const pts = f.path && opPathK > 0.01 ? cutPath(f.path, from, to) : null;
  // full strength along most of it, fading out over the last metres
  setOpLine(opLines.path, pts, 1, (ahead) => clamp((ahead - from) / 0.8, 0, 1) * clamp((to - ahead) / Math.min(4, (to - from) * 0.2), 0, 1));
}

function updatePerception(dt) {
  const f = feed.latest();
  updateOpLines(f, dt);
  const leads = f ? f.leads.filter((l) => l.prob >= 0.2).slice(0, 2) : [];   // openpilot already vetted them (status)
  while (vehicleLayer.scene && leadSlots.length < leads.length) leadSlots.push(makeTracked(true));
  leadSlots.forEach((t, i) => {
    const l = leads[i];
    if (!l) { t.visible = false; return; }
    moveTracked(t, l.dRel, l.side, l.side, l.vLead ?? car.v + l.vRel, l.vRel, dt);
  });
  updateSideCars(f, dt);
}
// Glide a sensed car to where openpilot says it is: dRel metres past our bumper, side metres
// right of our centre line (sidePath: right of openpilot's path, for placing along the route).
function moveTracked(t, dRel, side, sidePath, v, vRel, dt) {
  // New positions come 10 times a second: in between, let the car keep closing or pulling away
  // at the speed openpilot reported, so it glides instead of stepping.
  const age = clamp((Date.now() - (feed.latest()?.t ?? Date.now())) / 1000, 0, 0.4);
  const ahead = dRel + (vRel || 0) * age + ((vehicles.ego?.length ?? 5) + (t.car.length ?? 4.7)) / 2;   // centre to centre
  const s = trip ? sidePath : side;
  if (!t.visible) { t.ahead = ahead; t.side = s; }
  t.ahead = lerp(t.ahead, ahead, ease(8, dt));
  t.side = lerp(t.side, s, ease(4, dt));
  t.brake = vRel < -1 || v < 0.3;
  t.v = v;
  t.visible = true;
  if (trip) {
    const d = car.d + t.ahead;
    const p = placeOnRoute(trip.route, d, egoSide(d) + t.side);
    t.ll = p.ll; t.h = p.h;
  } else {
    const h = car.heading;
    t.ll = toLL(Math.sin(h) * t.ahead + Math.cos(h) * t.side, Math.cos(h) * t.ahead - Math.sin(h) * t.side, car.ll);
    t.h = h;
  }
  t.car.update({ dist: t.v * dt, brake: t.brake, lights: LIGHTING[preset].lights });
}
// Radar cars in the lanes beside ours. Each keeps its own car from frame to frame (same radar
// id, else the nearest), so they glide instead of swapping, and a car that drops out for a
// moment stays put briefly instead of blinking.
function updateSideCars(f, dt) {
  const cars = f?.sideCars ?? [];
  const egoV = f?.vEgo ?? car.v, len = vehicles.ego?.length ?? 5;
  const used = new Set();
  for (const c of cars) {
    let slot = sideSlots.find((t) => t.visible && !used.has(t) && t.id === c.id);
    if (!slot) {
      let best = 6;
      for (const t of sideSlots) {
        if (!t.visible || used.has(t)) continue;
        const dd = Math.hypot(t.ahead - (c.dRel + len), t.side - (trip ? c.sidePath : c.side));
        if (dd < best) { best = dd; slot = t; }
      }
    }
    if (!slot) slot = sideSlots.find((t) => !t.visible && !used.has(t));
    if (!slot && vehicleLayer.scene && sideSlots.length < SIDE_SLOTS) sideSlots.push(slot = makeTracked(false));
    if (!slot) continue;
    used.add(slot);
    slot.id = c.id;
    slot.miss = 0;
    moveTracked(slot, c.dRel, c.side, c.sidePath, egoV + c.vRel, c.vRel, dt);
  }
  for (const t of sideSlots) {
    if (used.has(t) || !t.visible) continue;
    if ((t.miss += dt) > 0.6) t.visible = false;
  }
}
function perceptionStatus(state) {
  if (state === 'live') toast('openpilot connected: showing what it sees');
  else if (state === 'lost') toast('openpilot signal lost: simulated traffic only', 3000);
  else if (state === 'unreachable') toast(`Can't reach the comma at ${streamLabel(feed.url)}. Same Wi-Fi? Bridge running?`, 4000);
  syncSettingsUI?.();
}

/* ───────────────────────── weather ───────────────────────── */
const currentWeather = () => (settings.weather === 'live' ? weather?.live || FORCED.clear : FORCED[settings.weather] || FORCED.clear);
let weatherT = 0, particleK = -1;
function updateWeather(dt) {
  if ((weatherT -= dt) > 0 || !map) return;
  weatherT = 1;
  weather?.update(gpsPos || car.ll, settings.weather === 'live' && mapMode === 'online');
  const w = currentWeather();
  // Falling rain and snow only while slow: full below ~18 mph, gone by ~36 mph, so nothing
  // moves across the screen at speed. Wet roads stay.
  const k = Q().particles && mapMode === 'online' ? Math.round(clamp(1 - (car.v - 8) / 8, 0, 1) * 10) / 10 : 0;
  if (w !== weatherNow || k !== particleK) { weatherNow = w; particleK = k; applyWeather(); }
}
function applyWeather() {
  if (!map) return;
  const w = weatherNow, k = Math.max(0, particleK);
  // Only touch rain / snow when one is (or was) falling: clearing an effect that was
  // never set makes WebGL warnings.
  const rainOn = w.kind === 'rain' && k > 0, snowOn = w.kind === 'snow' && k > 0;
  try {
    if (rainOn || map.getRain?.()) map.setRain(rainOn ? {
      density: (0.2 + 0.55 * w.intensity) * k, intensity: 0.4 + 0.6 * w.intensity, color: '#9aa6b8', opacity: 0.45,
      vignette: 0, 'center-thinning': 0.85, 'distortion-strength': 0.25, 'droplet-size': [2.2, 16], direction: [0, 80],
    } : null);
    if (snowOn || map.getSnow?.()) map.setSnow(snowOn ? {
      density: (0.2 + 0.5 * w.intensity) * k, intensity: 0.6 + 0.4 * w.intensity, color: '#ffffff', opacity: 0.8,
      vignette: 0, 'center-thinning': 0.8, 'flake-size': 0.7, direction: [0, 50],
    } : null);
  } catch (e) { console.warn('Weather effects unavailable:', e); }
  // Wet roads: darker asphalt (and headlight reflections, below).
  const asphalt = w.wet ? '#222428' : '#2f3136';
  if (map.getLayer('nd-asphalt')) map.setPaintProperty('nd-asphalt', 'fill-color', asphalt);
  if (map.getLayer('nd-city-asphalt')) map.setPaintProperty('nd-city-asphalt', 'line-color', asphalt);
}

// Headlight and tail-light reflections streaking along a wet road (night and dusk).
let wetMats = null;
function getWetMats() {
  if (wetMats) return wetMats;
  const c = document.createElement('canvas'); c.width = 32; c.height = 128;
  const x = c.getContext('2d');
  x.translate(16, 128); x.scale(1, 8);
  const g = x.createRadialGradient(0, 0, 0, 0, 0, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(-16, -16, 32, 16);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = (color, opacity) => new THREE.MeshBasicMaterial({ map: tex, color, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  wetMats = {
    geo: new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0),
    head: mat(0xffe9c4, 0.32), tail: mat(0xff2a1a, 0.22), brake: mat(0xff2a1a, 0.5),
  };
  return wetMats;
}
function addWetFx(v) {
  if (!v || v.wet) return v;
  const M = getWetMats(), L = v.length ?? 4.7;
  const front = new THREE.Mesh(M.geo, M.head);
  front.scale.set(1.8, 8, 1); front.position.set(0, L / 2 - 0.2, 0.025);
  const rear = new THREE.Mesh(M.geo, M.tail);
  rear.scale.set(1.6, 5, 1); rear.rotation.z = Math.PI; rear.position.set(0, -L / 2 + 0.2, 0.025);
  const g = new THREE.Group();
  g.add(front, rear);
  g.visible = false;
  v.object.add(g);
  v.wet = g; v.wetRear = rear;
  return v;
}
function stepWetFx() {
  const on = weatherNow.wet && Q().reflections && LIGHTING[preset].lights;
  const set = (v, braking) => {
    if (!v?.wet) return;
    v.wet.visible = on;
    if (on) v.wetRear.material = braking ? wetMats.brake : wetMats.tail;
  };
  set(vehicles.ego, car.braking);
  for (const n of vehicles.npcs) set(n.car, n.braking);
  for (const t of tracked) set(t.car, t.brake);
}

/* ───────────────────────── graphics quality ───────────────────────── */
function applyQuality() {
  const q = Q();
  scenery?.setDetail(q.scenery);
  flowT = 0;          // re-cap the traffic now
  particleK = -1;     // re-apply rain / snow
}
function watchBattery() {
  navigator.getBattery?.().then((b) => {
    const f = () => { if (autoQuality.setBattery(b.level, b.charging) && settings.quality === 'auto') applyQuality(); };
    f();
    b.addEventListener('levelchange', f);
    b.addEventListener('chargingchange', f);
  }).catch(() => {});
}

/* ───────────────────────── ego simulation ───────────────────────── */
// Lanes we'll use between here and route distance d (squeezed by any lane drop there).
function egoSpanTo(d) {
  const L = trip.lanes, [lo, hi] = L.egoSpan(car.d - 10, d + 5), c = Math.min(L.count(d), L.count(d + 18));
  return [Math.min(lo, c - 1), Math.min(hi, c - 1)];
}
// Our turn signal: on while the lane plan moves us over, and before every turn or exit.
function egoBlink() {
  if (!trip?.lanes || trip.arrived) return null;
  const d = car.d, look = Math.max(30, car.v * 3);
  const shift = egoSide(d + look) - egoSide(d);
  if (Math.abs(shift) > 0.8) return shift > 0 ? 'R' : 'L';
  for (const s of trip.steps) {
    if (s.d < d - 4) continue;
    if (s.d - d > look) break;
    if (!TURNISH.has(s.type)) continue;
    if (/left|uturn/.test(s.mod || '')) return 'L';
    if (/right/.test(s.mod || '')) return 'R';
  }
  return null;
}

function stepSim(dt) {
  const r = trip.route;
  if (trip.preview || trip.starting) { car.v = 0; car.braking = true; return 0; }   // waiting for Go
  let target = trip.arrived ? 0 : plannedSpeed(trip, car.d, 1, trip.flowAt(car.d));
  for (const n of vehicles.npcs) {
    if (!onRoad(n) || n.dir !== 1 || n.d < car.d) continue;
    if (!overlaps(egoSpanTo(n.d), lanesOf(n, n.d))) continue;
    const gap = n.d - car.d - ((n.car?.length ?? 4.7) + (vehicles.ego?.length ?? 5)) / 2 - 0.4;
    if (gap <= 0) { target = Math.min(target, Math.max(0, n.v - 2.5)); continue; }   // alongside as lanes merge: let it go first
    if (gap < followRange(car.v)) target = Math.min(target, followSpeed(n.v, gap));
  }
  target = Math.min(target, cornerLimit(car), turnLimit(car), signalLimit(car.d, car.v, 1), signLimit(car, dt));
  // A preview shouldn't sit at a red for long: after a few seconds the light changes.
  const sig = nextSignal(car.d, 1);
  if (sig && car.v < 0.3 && sig.d - STOP_LINE - car.d < 30 && signalPhase(sig, sceneClock) !== 'g') {
    trip.sigWait += dt;
    if (trip.sigWait > 7) { forceGreen(sig, sceneClock); trip.sigWait = 0; }
  } else trip.sigWait = 0;
  const rem = r.length - car.d;
  target = Math.min(target, Math.sqrt(2 * 2.2 * Math.max(0, rem - 1.5)));
  if (trip.stops.length) {
    // Pull up at the next stop for a few seconds, then carry on.
    const toStop = trip.legEnds[trip.legIdx] - car.d;
    target = Math.min(target, Math.sqrt(2 * 2.2 * Math.max(0, toStop - 1.5)));
    if (toStop < 2.5 && car.v < 0.3) { trip.dwell += dt; if (trip.dwell > 3) reachStop(); }
  }

  const before = car.v;
  car.v = approach(car.v, target, dt);
  car.braking = car.v < before - 0.01 || car.v < 0.1;
  const step = car.v * dt;
  car.d = Math.min(r.length, car.d + step);
  car.odo += step;

  const p = placeEgo(r, car.d);
  car.ll = p.ll;
  car.heading = p.h;
  const steer = clamp(-angDiff(r.headingAt(car.d, 3), r.headingAt(car.d + 6, 3)) * 1.4, -0.55, 0.55);
  car.steer = lerp(car.steer, steer, ease(6, dt));

  if (rem < 2.5 && car.v < 0.3) arrive();
  return step;
}

// Live GPS: the next light does what you do. Slowing to stop for it turns it red (amber
// first if it was green); driving up to it at speed, or pulling away from it, turns it green.
// Traffic around you obeys the same light.
const LIGHT_AHEAD = 130;   // metres before the stop line where the light starts following you
function lightsFollowDriver(dt) {
  const st = trip.lightFollow ??= { v: car.v, a: 0 };
  // Smoothed speed and acceleration (GPS speed is noisy and arrives about once a second).
  const v = lerp(st.v, car.v, ease(2, dt));
  st.a = lerp(st.a, (v - st.v) / Math.max(dt, 1e-3), ease(2.2, dt));
  st.v = v;
  const sig = nextSignal(car.d, 1);
  if (!sig) return;
  const toLine = sig.d - STOP_LINE - car.d;
  if (toLine > LIGHT_AHEAD) return;
  const a = st.a, held = sig.hold?.want;
  const stopsAt = a < -0.3 ? toLine - (v * v) / (2 * -a) : Infinity;   // where braking like this ends
  let want = null;
  if (v < 2.2 && toLine < 35) want = v > 0.8 && a > 0.4 ? 'go' : 'stop';                // waiting, or setting off
  else if (a < -0.7 && toLine < 100 && stopsAt > -8 && stopsAt < 30) want = 'stop';     // braking for it
  else if (held === 'stop' && v > 2.2 && a > 0.3) want = 'go';                            // pulling away
  else if (v > 7 && a > -0.5) want = 'go';                                                // driving through
  else if (toLine < 12 && v > 4) want = 'go';                                             // already at it
  if (want) holdSignal(sig, want, sceneClock);
}

// Real GPS gives a position about once a second: the car keeps moving at its speed in between
// and each fix only nudges it (see gps.js). Speed comes from openpilot's wheel speed when the
// comma is connected (smooth and exact), else the GPS speed, else the distance between fixes.
let gpsRoute = null;
function gpsSpeed() {
  const f = feed.latest();
  if (f?.vEgo != null) return Math.max(0, f.vEgo);
  if (gpsFix.speed != null && !Number.isNaN(gpsFix.speed)) return Math.max(0, gpsFix.speed);
  return gpsFix.derivedSpeed ?? 0;
}
function stepGps(dt) {
  if (!gpsFix) return 0;
  const now = performance.now();
  const age = Math.min(2, (now - gpsFix.at) / 1000);   // past 2 s without a fix, stop extrapolating
  const k = ease(4, dt);
  gpsPos = gpsPos ? [lerp(gpsPos[0], gpsFix.ll[0], k), lerp(gpsPos[1], gpsFix.ll[1], k)] : gpsFix.ll.slice();
  const prev = car.ll.slice();
  const v = gpsSpeed();
  car.v = lerp(car.v, v, ease(6, dt));
  car.braking = car.v < 0.3;
  const gpsHeading = gpsFix.heading != null && !Number.isNaN(gpsFix.heading) && v > 1 ? gpsFix.heading * DEG : null;
  if (trip) {
    const pr = gpsFix.route === trip.route ? gpsFix.pr : (gpsFix.route = trip.route, gpsFix.pr = trip.route.project(toXY(gpsFix.ll, trip.route.ref)));
    const target = pr.d + v * age;
    if (gpsRoute !== trip.route) { gpsRoute = trip.route; car.d = target; }   // new route (or reroute): start from the fix
    else car.d += gpsStep(target - car.d - car.v * dt, car.v, dt);
    car.d = clamp(car.d, 0, trip.route.length);
    if (pr.dist < 30) {
      // Close to the route: snap into the driving lane like a sat-nav does.
      const p = placeEgo(trip.route, car.d);
      car.ll = p.ll;
      car.heading = lerpAngle(car.heading, p.h, k);
    } else {
      deadReckon(gpsHeading, age, v, k, dt);
    }
    if (pr.dist > 45 && now - lastReroute > 15000) {
      lastReroute = now;
      toast('Rerouting…');
      rerouteTrip();
    }
    lightsFollowDriver(dt);
    if (trip.stops.length && car.d > trip.legEnds[trip.legIdx] - 20) reachStop();
    if (trip.route.length - car.d < 15) arrive();
  } else {
    gpsRoute = null;
    deadReckon(gpsHeading, age, v, k, dt);
  }
  const moved = Math.hypot(...toXY(car.ll, prev));
  if (car.v > 0.5) car.odo += moved;
  return moved;
}
// Off the route (or with no route): carry on along the heading, pulled toward the fix moved on
// by the time since it came.
function deadReckon(gpsHeading, age, v, k, dt) {
  if (gpsHeading != null) car.heading = lerpAngle(car.heading, gpsHeading, k);
  const h = gpsHeading ?? car.heading;
  const fx = toXY(gpsFix.ll, car.ll);                       // the fix, metres east/north of the car
  const tx = fx[0] + Math.sin(h) * v * age, ty = fx[1] + Math.cos(h) * v * age;
  // along the heading: drive on and pull like on a route; across it: ease over
  const ex = Math.sin(car.heading), ey = Math.cos(car.heading);
  const along = tx * ex + ty * ey, across = tx * ey - ty * ex;
  const step = gpsStep(along - car.v * dt, car.v, dt), side = Math.abs(across) > 25 ? across : across * ease(GPS_PULL * 2, dt);
  car.ll = toLL(ex * step + ey * side, ey * step - ex * side, car.ll);
}

function setDriveMode(mode, { quiet = false } = {}) {
  if (mode === 'gps') {
    if (!navigator.geolocation) { if (!quiet) toast('Location is not available in this browser'); return; }
    if (gpsWatch == null) {
      gpsWatch = navigator.geolocation.watchPosition(
        (p) => {
          const ll = [p.coords.longitude, p.coords.latitude], at = performance.now();
          // Some phones report no speed: work it out from the last two fixes.
          const prev = gpsFix, dts = prev ? (at - prev.at) / 1000 : 0;
          const derivedSpeed = prev && dts > 0.3 && dts < 5 ? Math.hypot(...toXY(ll, prev.ll)) / dts : prev?.derivedSpeed;
          gpsFix = { ll, at, speed: p.coords.speed, heading: p.coords.heading, derivedSpeed };
        },
        (e) => {
          if (driveMode !== 'gps') return;
          toast(e.code === 1 ? 'Location permission is off. Using a simulated drive.' : `Location: ${e.message}`, 3500);
          setDriveMode('sim', { quiet: true });
          if (!trip) setFrom('Downtown San Francisco (demo)', false);
        },
        { enableHighAccuracy: true, maximumAge: 1000 },
      );
    }
  } else if (gpsWatch != null) {
    navigator.geolocation.clearWatch(gpsWatch);
    gpsWatch = null; gpsFix = null; gpsPos = null; gpsRoute = null;
  }
  const wasSim = driveMode === 'sim';
  driveMode = mode;
  // Simulating picks up from wherever the car currently is along the route.
  if (mode === 'sim' && !wasSim && trip) {
    const p = placeEgo(trip.route, car.d);
    car.ll = p.ll; car.heading = p.h; car.commit = -1;
  }
  if (mode === 'gps') lastReroute = 0;
  $('apLabel').textContent = mode === 'gps' ? 'Live GPS' : 'Simulated drive';
  $('apSub').textContent = mode === 'gps' ? 'Following your location' : 'Previewing the route';
  updateModeButton();
}

const MODE_ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z" fill="currentColor"/></svg>',
  live: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/></svg>',
};
function updateModeButton() {
  $('btnMode').innerHTML = driveMode === 'gps' ? `${MODE_ICON.play}Simulate` : `${MODE_ICON.live}Live GPS`;
  $('btnMode').title = driveMode === 'gps' ? 'Preview the drive along the route' : 'Follow your real location';
}

/* ───────────────────────── camera ───────────────────────── */
function setInteractive(on) {
  for (const h of ['dragPan', 'dragRotate', 'scrollZoom', 'touchZoomRotate', 'touchPitch', 'doubleClickZoom', 'keyboard', 'boxZoom']) {
    if (map[h]) on ? map[h].enable() : map[h].disable();
  }
}

function setCamMode(mode) {
  if (cam.mode === 'explore') leaveExplore();
  cam.mode = mode;
  const m = CAM_MODES[mode];
  cam.orbit = wrap180(cam.orbit);
  cam.tOrbit = mode === 'orbit' ? cam.orbit : 0;
  cam.tPitch = m.pitch; cam.tZoom = m.zoom; cam.tPad = m.pad;
  $('camLabel').textContent = m.label;
  updateRecenter();
}

function enterExplore() {
  if (cam.mode === 'explore') return;
  cam.prevMode = cam.mode;
  cam.mode = 'explore';
  setInteractive(true);
  $('btnExplore').classList.add('on');
  updateRecenter();
}

function leaveExplore() {
  // Pick up from wherever the user left the map so the fly-back is smooth.
  const H = map.getContainer().clientHeight || 1;
  cam.pitch = map.getPitch(); cam.zoom = map.getZoom();
  cam.pad = (map.getPadding().top || 0) / H;
  cam.orbit = wrap180(map.getBearing() - cam.follow);
  cam.mode = cam.prevMode || 'chase';
  setInteractive(false);
  $('btnExplore').classList.remove('on');
  showAlts(false);
}

function recenter() {
  setCamMode(cam.mode === 'explore' ? cam.prevMode || 'chase' : cam.mode);
}

// Go: leave the overview, fly down behind the car into the street view, then drive.
function startNavigation() {
  if (!trip?.preview) return;
  trip.preview = false;
  trip.starting = true;
  setTripUI(true);
  showAlts(false);
  popup?.remove();
  cam.idleView = false;
  if (cam.mode !== 'explore') enterExplore();
  setInteractive(false);
  const m = CAM_MODES.chase, H = map.getContainer().clientHeight;
  const t = trip;
  map.flyTo({
    center: car.ll, zoom: m.zoom, pitch: m.pitch, bearing: car.heading / DEG,
    padding: { top: H * m.pad, bottom: liftFor(H, H * m.pad), left: 0, right: 0 },
    duration: 2800, curve: 1.25, essential: true,
  });
  map.once('moveend', () => {
    if (trip !== t) return;
    cam.follow = car.heading / DEG;
    cam.prevMode = 'chase';
    leaveExplore();
    setCamMode('chase');
    t.starting = false;
    updateWakeLock();
  });
}

function routeOverview() {
  if (!trip) return;
  enterExplore();
  const b = new mapboxgl.LngLatBounds();
  trip.route.coords.forEach((c) => b.extend(c));
  map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  trip.alts.forEach((a) => a.geometry.coordinates.forEach((c) => b.extend(c)));
  showAlts(trip.alts.length > 0);
  const W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
  const side = W < 700 ? 40 : 200;
  // Room for the turn banner above and the trip card below; on a short screen (a phone turned
  // sideways) both shrink so the route still gets about half the height.
  map.fitBounds(b, { padding: { top: Math.min(110, H * 0.2), bottom: Math.min(200, H * 0.32), left: side, right: side * 0.6 }, pitch: 35, bearing: map.getBearing(), duration: 1400 });
}

function updateCamera(dt) {
  if (cam.mode === 'explore') return;
  const k = cam.dragging ? 1 : ease(6, dt);
  if (cam.mode === 'orbit' && !cam.dragging) cam.tOrbit += dt * 9;
  cam.orbit = lerp(cam.orbit, cam.tOrbit, k);
  cam.pitch = lerp(cam.pitch, cam.tPitch, ease(6, dt));
  cam.zoom = lerp(cam.zoom, cam.tZoom, ease(6, dt));
  cam.pad = lerp(cam.pad, cam.tPad, ease(4, dt));
  // Chase camera: aim a little down the road (so it swings into a bend just before the car
  // does) and follow that aim on a critically damped spring instead of a plain lag.
  const chase = cam.mode === 'chase' && !cam.dragging;
  let aim = car.heading;
  if (chase && trip && !trip.preview && !trip.arrived) {
    const look = clamp(car.v * 0.9, 0, 22);
    aim = car.heading + angDiff(car.heading, trip.route.headingAt(car.d + look, 6)) * 0.4;
  }
  if (dt > 0) {
    const w = 2.6, err = angDiff(cam.follow * DEG, aim) / DEG;
    cam.followV = clamp((cam.followV || 0) + (err * w * w - 2 * w * (cam.followV || 0)) * dt, -120, 120);
    cam.follow += cam.followV * dt;
  }
  // Speed: pull back a little so there's more road ahead (up to ~1.5× further at 60 mph).
  cam.speedK = lerp(cam.speedK || 0, cam.mode === 'chase' || cam.mode === 'high' ? clamp((car.v - 6) / 21, 0, 1) : 0, ease(0.8, dt));
  // Lean: while turning, slide the view toward the inside of the bend (the car drifts to the
  // outside of the screen), like a game chase cam. Small, smooth, and off while you drag.
  const W = map.getContainer().clientWidth;
  cam.lean = lerp(cam.lean || 0, chase ? clamp((cam.followV || 0) * W * 0.003, -W * 0.08, W * 0.08) : 0, ease(2.5, dt));
  // Street-canyon guard: looking across the street would put the camera inside the
  // buildings. Like a game chase cam, slide in toward the car (≈15 m) as the view
  // turns side-on, then cap the tilt so the across-street offset D·sin(pitch)·side
  // stays under ~6 m, and bring the car up toward screen centre.
  const side = Math.abs(Math.sin(cam.orbit * DEG));
  const H = map.getContainer().clientHeight;
  const KC = (H / 2 / Math.tan(18.43 * DEG)) * ((40075016.686 * Math.cos(car.ll[1] * DEG)) / 512);
  const zSide = Math.log2(KC / 15);
  const zoom = Math.min(23.5, Math.max(cam.zoom - 0.6 * cam.speedK, lerp(cam.zoom, zSide, Math.sqrt(side))));
  const D = KC / 2 ** zoom;
  const pitchCap = side * D > 6 ? Math.asin(6 / (side * D)) / DEG : 85;
  const padTop = H * lerp(cam.pad + 0.04 * cam.speedK, 0.12, side);
  map.jumpTo({
    center: car.ll,
    bearing: cam.follow + cam.orbit,
    pitch: Math.min(cam.pitch, pitchCap),
    zoom,
    padding: { top: padTop, bottom: liftFor(H, padTop), left: Math.max(0, -cam.lean), right: Math.max(0, cam.lean) },
  });
}

function updateRecenter() {
  const m = CAM_MODES[cam.mode];
  const off = cam.mode === 'explore' || !m ||
    (cam.mode !== 'orbit' && Math.abs(wrap180(cam.tOrbit)) > 2) ||
    Math.abs(cam.tPitch - m.pitch) > 2 || Math.abs(cam.tZoom - m.zoom) > 0.15;
  $('btnRecenter').classList.toggle('attn', off);
}

function bindCameraInput() {
  const el = map.getCanvasContainer();
  const pts = new Map();
  let pinch0 = 0, zoom0 = 0;
  // Long-press (touch) = right-click: drop a destination, add a stop, save a place.
  let press = null;
  const cancelPress = () => { if (press) clearTimeout(press.t); press = null; };
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') {
      cancelPress();
      const r = el.getBoundingClientRect();
      const pt = [e.clientX - r.left, e.clientY - r.top];
      press = { x: e.clientX, y: e.clientY, t: setTimeout(() => {
        press = null;
        const ll = map.unproject(pt);
        onContextMenu({ lngLat: ll });
      }, 600) };
    }
  }, true);
  el.addEventListener('pointermove', (e) => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress();
  }, true);
  el.addEventListener('pointerup', cancelPress, true);
  el.addEventListener('pointercancel', cancelPress, true);

  // Following the car: one finger (or the left mouse button) pans, which frees the camera
  // (Recenter brings it back); two fingers pinch to zoom, twist to turn the view around the
  // car and slide up/down together to tilt; right-drag (or Ctrl-drag) turns and tilts too.
  // In the free map, Mapbox's own gestures do all of this.
  let twist0 = 0, mid0 = null, orbit0 = 0, pitch0 = 0, panning = null;
  const two = () => {
    const [a, b] = [...pts.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, ang: Math.atan2(b.y - a.y, b.x - a.x), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };
  el.addEventListener('pointerdown', (e) => {
    if (cam.mode === 'explore') return;
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, turn: e.button === 2 || e.ctrlKey });
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic or already released */ }
    panning = null;
    if (pts.size === 2) {
      const g = two();
      pinch0 = g.d; zoom0 = cam.tZoom; twist0 = g.ang; mid0 = [g.mx, g.my]; orbit0 = cam.tOrbit; pitch0 = cam.tPitch;
    }
    cam.dragging = true;
    hideHint();
  });
  el.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (panning === e.pointerId) { map.panBy([-dx, -dy], { duration: 0 }); return; }
    if (pts.size === 1) {
      if (p.turn) {
        if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 6) popup?.remove();   // a right-drag, not a right-click
        cam.tOrbit += dx * 0.3;
        cam.tPitch = clamp(cam.tPitch - dy * 0.2, 0, 85);
        cam.pitch = cam.tPitch;
      } else if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 8 && cam.mode !== 'explore') {
        // Start panning: hand the camera to the free map and move it with the finger.
        enterExplore();
        panning = e.pointerId;
        cam.dragging = false;
        map.panBy([p.x0 - e.clientX, p.y0 - e.clientY], { duration: 0 });
        return;
      }
    } else if (pts.size === 2) {
      const g = two();
      cam.tZoom = clamp(zoom0 + Math.log2(g.d / pinch0), ZOOM_MIN, 23);
      cam.tOrbit = orbit0 - wrapPi(g.ang - twist0) / DEG;
      cam.tPitch = clamp(pitch0 - (g.my - mid0[1]) * 0.25, 0, 85);
      cam.pitch = lerp(cam.pitch, cam.tPitch, 0.5);
    }
    updateRecenter();
  });
  const up = (e) => {
    pts.delete(e.pointerId);
    if (panning === e.pointerId) panning = null;
    if (pts.size === 1) { const [q] = pts.values(); q.x0 = q.x; q.y0 = q.y; }   // a lifted finger: don't jump
    if (!pts.size) cam.dragging = false;
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('contextmenu', (e) => { if (cam.mode !== 'explore') e.preventDefault(); });
  el.addEventListener('wheel', (e) => {
    if (cam.mode === 'explore') return;
    e.preventDefault();
    cam.tZoom = clamp(cam.tZoom - e.deltaY * (e.ctrlKey ? 0.01 : 0.0022), ZOOM_MIN, 23);
    updateRecenter();
    hideHint();
  }, { passive: false });
  el.addEventListener('dblclick', () => { if (cam.mode !== 'explore') recenter(); });

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.metaKey || e.ctrlKey) return;
    const k = e.key.toLowerCase();
    if (k === '/') { e.preventDefault(); return trip ? editDestination() : $('search').focus(); }
    if (k === 'v') return $('btnVoice').click();
    if (k === 'escape') return closeSettings();
    if (k === 'm') return cam.mode === 'explore' ? recenter() : enterExplore();
    if (k === 'r') return recenter();
    if (k === 'enter' && trip?.preview) return startNavigation();
    if (k === ' ') { e.preventDefault(); return togglePlay(); }
    if (k === 'l') return cyclePreset();
    if (cam.mode === 'explore') return;
    if (k === 'c') return cycleCam();
    if (k === 'arrowleft' || k === 'a') cam.tOrbit -= 10;
    else if (k === 'arrowright' || k === 'd') cam.tOrbit += 10;
    else if (k === 'arrowup' || k === 'w') cam.tPitch = clamp(cam.tPitch + 4, 0, 85);
    else if (k === 'arrowdown' || k === 's') cam.tPitch = clamp(cam.tPitch - 4, 0, 85);
    else if (k === '=' || k === '+') cam.tZoom = clamp(cam.tZoom + 0.3, ZOOM_MIN, 23);
    else if (k === '-' || k === '_') cam.tZoom = clamp(cam.tZoom - 0.3, ZOOM_MIN, 23);
    else return;
    e.preventDefault();
    updateRecenter();
  });
}

function cycleCam() {
  cam.idleView = false;
  const base = cam.mode === 'explore' ? cam.prevMode : cam.mode;
  setCamMode(CAM_ORDER[(CAM_ORDER.indexOf(base) + 1) % CAM_ORDER.length]);
}

const LIGHT_ORDER = ['auto', 'night', 'dusk', 'day'];
function cyclePreset() {
  setSetting('lighting', LIGHT_ORDER[(LIGHT_ORDER.indexOf(settings.lighting) + 1) % LIGHT_ORDER.length]);
  toast(`Lighting: ${settings.lighting === 'auto' ? `auto (${preset} now)` : settings.lighting}`, 1400);
}

function applyPreset() {
  const p = settings.lighting === 'auto' ? autoPreset(car.ll) : settings.lighting;
  if (p === preset) return;
  preset = p;
  if (mapMode === 'online') map?.setConfigProperty('basemap', 'lightPreset', p);
  applyLighting();
}

// Day / dusk / dawn / night from the sun's height at the car's position right now.
function autoPreset(ll) {
  const rad = DEG, d = Date.now() / 86400000 - 10957.5;            // days since J2000
  const g = (357.529 + 0.98560028 * d) * rad;
  const L = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24;
  const ha = wrapPi((gmst * 15 + ll[0]) * rad - ra);
  const lat = ll[1] * rad;
  const alt = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha)) / rad;
  if (alt > 8) return 'day';
  if (alt > -5) return ha < 0 ? 'dawn' : 'dusk';
  return 'night';
}

function togglePlay() {
  playing = !playing;
  $('btnPlay').innerHTML = playing ? ICON.pause : ICON.play;
}

/* ───────────────────────── context menu on the map ───────────────────────── */
function onContextMenu(e) {
  popup?.remove();
  const ll = [e.lngLat.lng, e.lngLat.lat];
  const el = document.createElement('div');
  el.className = 'ctx';
  el.innerHTML = `<button data-a="go">${trip && !trip.preview && !trip.arrived ? 'Navigate here' : 'Route here'}</button>` +
    (trip ? '<button data-a="stop">Add as a stop</button>' : '') +
    '<button data-a="home">Save as Home</button><button data-a="work">Save as Work</button>' +
    '<button data-a="move">Place car here</button>';
  el.addEventListener('click', async (ev) => {
    const a = ev.target.closest('button')?.dataset.a;
    popup?.remove();
    if (a === 'go') navigateTo({ name: 'Dropped pin', lngLat: ll });
    if (a === 'stop') addStop({ name: (await reverseName(ll)) || 'Dropped pin', lngLat: ll });
    if (a === 'home' || a === 'work') savePlace(a, { name: (await reverseName(ll)) || 'Dropped pin', sub: '', lngLat: ll });
    if (a === 'move') teleport(ll);
  });
  popup = new mapboxgl.Popup({ closeButton: false, className: 'nd-pop', offset: 8 }).setLngLat(e.lngLat).setDOMContent(el).addTo(map);
}

/* ───────────────────────── HUD ───────────────────────── */
const ICON = {
  pause: '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z" fill="currentColor"/></svg>',
};

function maneuverIcon(type, mod) {
  const P = {
    straight: 'M12 20V5M7 10l5-5 5 5',
    turn: 'M7 20v-7a5 5 0 0 1 5-5h7M15 4l4 4-4 4',
    slight: 'M9 20v-7l7-7M11 6h5v5',
    sharp: 'M8 20V8l9 9M17 11v6h-6',
    uturn: 'M8 20V10a4 4 0 0 1 8 0v8M12 14l4 4 4-4',
    arrive: 'M12 21s6-5.3 6-11a6 6 0 0 0-12 0c0 5.7 6 11 6 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
    roundabout: 'M12 20v-5M12 15a4 4 0 1 1 4-4h3M16 8l3 3-3 3',
  };
  let key = 'straight', flip = false;
  if (type === 'arrive') key = 'arrive';
  else if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn') key = 'roundabout';
  else if (mod) {
    if (mod === 'uturn') { key = 'uturn'; flip = true; }
    else if (mod.startsWith('sharp')) key = 'sharp';
    else if (mod.startsWith('slight')) key = 'slight';
    else if (mod === 'left' || mod === 'right') key = 'turn';
    if (mod.includes('left')) flip = true;
  }
  return `<svg viewBox="0 0 24 24"${flip ? ' style="transform:scaleX(-1)"' : ''}><path d="${P[key]}"/></svg>`;
}

function laneIcon(c) {
  const dir = c.active_direction || c.directions?.[0] || 'straight';
  return maneuverIcon('turn', dir === 'straight' || dir === 'none' ? null : dir);
}

const OVER_LIMIT = () => (metric() ? 8 / 3.6 : 5 / MS_TO_MPH);   // warn ~5 mph / 8 km/h over
let lastIcon = '', lastLanes = '', lastThen = '';
let lastSense = '';
function updateHUD() {
  $('speed').textContent = Math.round(speedOut(car.v));
  // What the traffic around you is based on: openpilot's view, or live traffic data.
  const f = feed.latest(), lead = f?.leads[0];
  const sense = f ? `openpilot · ${lead ? fmtDist(lead.dRel) : 'clear'}`
    : trip && traffic ? (flow.level === 'unknown' ? 'Simulated traffic' : `${flow.level[0].toUpperCase()}${flow.level.slice(1)} traffic`) : '';
  if (sense !== lastSense) { $('senseLine').textContent = sense; $('senseLine').classList.toggle('live', !!f); lastSense = sense; }
  $('odo').textContent = metric() ? `${(car.odo / 1000).toFixed(1)} km` : `${(car.odo / 1609.344).toFixed(1)} mi`;

  if (!trip) {
    $('turn').classList.add('hidden');
    $('limitSign').classList.remove('over');
    $('speed').classList.remove('over');
    return;
  }
  const lim = trip.limitAt(car.d);
  $('limitVal').textContent = Math.round(speedOut(lim) / 5) * 5;
  const over = car.v > 3 && car.v > lim + OVER_LIMIT();
  $('limitSign').classList.toggle('over', over);
  $('speed').classList.toggle('over', over);

  const idx = trip.steps.findIndex((s, i) => i > 0 && s.type !== 'depart' && s.d > car.d + 0.5);
  const next = idx >= 0 ? trip.steps[idx] : trip.steps[trip.steps.length - 1];
  const toNext = Math.max(0, next.d - car.d);
  const icon = maneuverIcon(next.type, next.mod);
  if (icon !== lastIcon) { $('turnIco').innerHTML = icon; lastIcon = icon; }
  $('turnDist').textContent = fmtDist(toNext);
  $('turnRoad').textContent = next.text;

  // Lane guidance once the turn is close.
  const lanes = next.lanes && toNext < 400 ? next.lanes.map((c) => `<i class="${c.active ? 'on' : ''}">${laneIcon(c)}</i>`).join('') : '';
  if (lanes !== lastLanes) {
    $('turnLanes').innerHTML = lanes;
    $('turnLanes').classList.toggle('hidden', !lanes);
    lastLanes = lanes;
  }
  // "Then …" when the following maneuver comes right after this one.
  const after = idx >= 0 ? trip.steps.slice(idx + 1).find((s) => s.type !== 'depart') : null;
  const then = after && next.type !== 'arrive' && after.d - next.d < 160 ? maneuverIcon(after.type, after.mod) : '';
  if (then !== lastThen) {
    $('turnThenIco').innerHTML = then;
    $('turnThen').classList.toggle('hidden', !then);
    lastThen = then;
  }
  $('turn').classList.remove('hidden');

  const rem = Math.max(0, trip.route.length - car.d);
  const remSec = remainingSeconds();
  $('etaTime').textContent = fmtClock(new Date(Date.now() + remSec * 1000));
  $('etaMin').textContent = fmtDur(remSec);
  $('etaDist').textContent = fmtDist(rem);

  // Traffic delay compared with a typical day.
  const note = $('trafficNote');
  if (trip.typical != null) {
    const delay = (trip.duration - trip.typical) / 60;
    note.textContent = delay >= 2 ? `+${Math.round(delay)} min traffic` : 'Light traffic';
    note.className = `traffic-note ${delay >= 10 ? 'bad' : delay >= 2 ? 'slow' : ''}`;
  } else note.textContent = '';

  // Alternatives only make sense near where the route started.
  if (trip.alts.length && car.d > 400) { trip.alts = []; setAlts(); }

}

function remainingSeconds() {
  const r = trip.route, R = trip.remDur;
  if (!R) return trip.duration * (Math.max(0, r.length - car.d) / r.length);
  const i = r.index(car.d);
  const seg = r.cum[i + 1] - r.cum[i];
  const f = seg > 0 ? clamp((car.d - r.cum[i]) / seg, 0, 1) : 0;
  return R[i + 1] + (R[i] - R[i + 1]) * (1 - f);
}

/* ───────────────────────── voice ───────────────────────── */
// Spoken prompts come from Mapbox's voice instructions. Inside the Android app the
// Capacitor text-to-speech plugin is used when present; in a browser, the Web Speech API.
function speak(text, force = false) {
  if (!text || (!settings.voice && !force)) return;
  const tts = Native.tts;
  if (tts) {
    tts.stop().catch(() => {}).finally(() => tts.speak({ text, lang: 'en-US', rate: 1.0 }).catch(() => {}));
    return;
  }
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.rate = 1.03;
  const v = speechSynthesis.getVoices().find((x) => /^en/i.test(x.lang) && /Google|Samantha|Natural|Ava|Zoe/i.test(x.name));
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}

function stopSpeech() {
  if (Native.tts) Native.tts.stop().catch(() => {});
  else if ('speechSynthesis' in window) speechSynthesis.cancel();
}

function stepVoice() {
  if (!trip || trip.preview || trip.starting) return;
  while (trip.voiceIdx < trip.voice.length && trip.voice[trip.voiceIdx].d <= car.d) {
    const v = trip.voice[trip.voiceIdx++];
    if (car.d - v.d < 60) speak(v.text);   // skip prompts already driven past (reroutes, fast-forward)
  }
}

const VOICE_ICON = {
  on: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
  off: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>',
};
function updateVoiceButton() {
  $('btnVoice').innerHTML = settings.voice ? VOICE_ICON.on : VOICE_ICON.off;
  $('btnVoice').classList.toggle('muted', !settings.voice);
}

/* ───────────────────────── keep the screen on ───────────────────────── */
let wakeLock = null;
async function updateWakeLock() {
  const want = settings.keepAwake && !!trip && document.visibilityState === 'visible';
  const ka = Native.keepAwake;
  if (ka) { (want ? ka.keepAwake() : ka.allowSleep()).catch(() => {}); return; }
  if (!('wakeLock' in navigator)) return;
  if (want && !wakeLock) {
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { wakeLock = null; }
  } else if (!want && wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}

async function shareEta() {
  if (!trip) return;
  $('moreMenu').classList.add('hidden');
  const text = `On my way to ${trip.name}. ETA ${$('etaTime').textContent} (${$('etaMin').textContent} away).`;
  try {
    const share = Native.share;
    if (share) await share.share({ text });
    else if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); toast('ETA copied to the clipboard'); }
  } catch { /* share sheet dismissed */ }
}

/* ───────────────────────── settings sheet ───────────────────────── */
function openSettings() { syncSettingsUI(); $('settings').classList.remove('hidden'); }
function closeSettings() { $('settings').classList.add('hidden'); }
function syncSettingsUI() {
  document.querySelectorAll('#settings .tog').forEach((b) => b.classList.toggle('on', !!settings[b.dataset.k]));
  document.querySelectorAll('#settings .seg').forEach((g) => {
    g.querySelectorAll('button').forEach((b) => b.classList.toggle('on', settings[g.dataset.k] === b.dataset.v));
  });
  $('qualityNow').textContent = settings.quality === 'auto' ? `now ${qualityLevel()}` : '';
  $('perceptionSummary').textContent = !COMMA_OK ? 'In the Android app' : settings.perceptionUrl
    ? `${streamLabel(settings.perceptionUrl)} · ` + ({
      live: 'connected', connecting: 'connecting…', lost: 'no signal', off: 'off',
      unreachable: "can't reach it: same Wi-Fi? bridge running?",
    }[feed.state] || '')
    : 'Not set: traffic is simulated';
  $('setPerception').textContent = settings.perceptionUrl ? 'Change' : 'Connect';
  $('setPerception').disabled = !COMMA_OK;
  $('homeName').textContent = settings.home?.name || 'Not set';
  $('workName').textContent = settings.work?.name || 'Not set';
  $('setHome').textContent = settings.home ? 'Change' : 'Set';
  $('setWork').textContent = settings.work ? 'Change' : 'Set';
}
function setSetting(k, v) {
  settings[k] = v;
  saveSettings();
  syncSettingsUI();
  if (k === 'voice') { updateVoiceButton(); if (v) speak('Voice guidance on'); else stopSpeech(); }
  if (k === 'units') { updateUnits(); rerouteTrip(); }   // reroute so spoken distances switch units too
  if (k === 'lighting') applyPreset();
  if (k === 'quality') {
    applyQuality();
    if (pixelRatioFor(v) !== bootPixelRatio) toast('Resolution changes the next time the app starts', 2600);
  }
  if (k === 'weather') { particleK = -1; weatherT = 0; if (v === 'live' && weather) weather.lastFetch = 0; }
  if (k === 'perceptionUrl') feed.setUrl(COMMA_OK ? v : '');
  if (k === 'terrain') applyTerrain();
  if (k.startsWith('avoid')) rerouteTrip();
  if (k === 'trafficMap' && map.getLayer('traffic')) map.setLayoutProperty('traffic', 'visibility', v ? 'visible' : 'none');
  if (k === 'trafficCars') { traffic = v; spawnTraffic(); }
  if (k === 'keepAwake') updateWakeLock();
  if (k === 'mapData') {
    if (v === 'offline' && !offlineRegions.length) { toast('Download a state first'); openOffline(); }
    checkMapMode();
  }
}
function updateUnits() {
  $('speedUnit').textContent = metric() ? 'KM/H' : 'MPH';
}

/* ───────────────────────── saved places ───────────────────────── */
let pickFor = null;   // 'home' | 'work' while choosing a saved place
function pickPlace(kind) {
  closeSettings();
  pickFor = kind;
  editDestination();
  $('whereTitle').textContent = kind === 'home' ? 'Set your home address' : 'Set your work address';
  $('search').placeholder = 'Search an address';
  $('cats').classList.add('hidden');
  $('chips').classList.add('hidden');
}
function savePlace(kind, p) {
  settings[kind] = { name: p.name, sub: p.sub || '', lngLat: p.lngLat };
  saveSettings();
  pickFor = null;
  closeResults();
  stopEditing();
  renderChips();
  toast(`${kind === 'home' ? 'Home' : 'Work'} saved · ${p.name}`);
}

function setTripUI(active) {
  editingDest = false;
  const previewing = active && !!trip?.preview;
  document.body.classList.toggle('previewing', previewing);
  $('btnEnd').textContent = previewing ? 'Cancel' : 'End';
  pickFor = null;
  $('whereTitle').textContent = 'Where are you going?';
  $('search').placeholder = 'Search a place or address';
  $('cats').classList.remove('hidden');
  $('tripIdle').classList.toggle('hidden', active);
  $('tripActive').classList.toggle('hidden', !active);
  $('searchX').classList.add('hidden');
  $('limitSign').classList.toggle('dim', !active);
  $('moreMenu').classList.add('hidden');
  $('search').value = '';
  if (active) updateDestName();
  else $('turn').classList.add('hidden');
  showFrom(fromLabel.text, fromLabel.live);
  renderChips();
}

// Pick a new destination mid-trip; the current trip keeps running until one is chosen.
function editDestination() {
  editingDest = true;
  $('tripActive').classList.add('hidden');
  $('tripIdle').classList.remove('hidden');
  $('searchX').classList.remove('hidden');
  $('moreMenu').classList.add('hidden');
  if (trip) showFrom(driveMode === 'gps' ? 'Your location' : 'Where the car is now', driveMode === 'gps');
  $('search').focus();
}
function stopEditing() {
  if (!editingDest) return;
  closeResults();
  setTripUI(!!trip);
}

// Recent destinations, plus the demo picks when you're around San Francisco.
function recents() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; }
}
function remember(place) {
  const list = recents().filter((p) => p.name !== place.name);
  list.unshift({ name: place.name, sub: place.sub || '', lngLat: place.lngLat });
  localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 5)));
}
const HOME_ICON = '<svg viewBox="0 0 24 24"><path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/></svg>';
const WORK_ICON = '<svg viewBox="0 0 24 24"><path d="M4 8h16v12H4zM9 8V5h6v3"/></svg>';
let chipList = [];
function renderChips() {
  const list = [];
  if (settings.home) list.push({ ...settings.home, name: 'Home', full: settings.home.name, icon: HOME_ICON });
  if (settings.work) list.push({ ...settings.work, name: 'Work', full: settings.work.name, icon: WORK_ICON });
  for (const p of recents()) {
    if (list.length >= 6) break;
    if (Math.hypot(...toXY(car.ll, p.lngLat)) < 300000) list.push(p);
  }
  if (Math.hypot(...toXY(car.ll, START)) < 40000) {
    for (const p of PLACES) if (list.length < 6 && !list.some((q) => q.name === p.name)) list.push(p);
  }
  chipList = list;
  $('chips').innerHTML = list.map((p, i) =>
    `<button class="chip${p.icon ? ' saved' : ''}" data-i="${i}" title="${escapeHtml(p.full || p.sub || p.name)}">${p.icon || ''}${escapeHtml(p.name)}</button>`).join('');
  $('chips').classList.toggle('hidden', !list.length || !!pickFor);
}

function renderCats() {
  $('cats').innerHTML = CATEGORIES.map((c, i) =>
    `<button class="cat" data-i="${i}"><svg viewBox="0 0 24 24"><path d="${c.icon}"/></svg>${c.label}</button>`).join('');
}

// Points along the rest of the route, evenly spaced (for search-along-route).
function routeAhead(n) {
  const r = trip.route, a = car.d, out = [];
  for (let k = 0; k < n; k++) {
    const p = r.pointAt(a + ((r.length - a) * k) / (n - 1));
    out.push(toLL(p[0], p[1], r.ref));
  }
  return out;
}
function polyline6(coords) {
  let out = '', pLat = 0, pLng = 0;
  const enc = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    return s + String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of coords) {
    const la = Math.round(lat * 1e6), lo = Math.round(lng * 1e6);
    out += enc(la - pLat) + enc(lo - pLng);
    pLat = la; pLng = lo;
  }
  return out;
}

const toPlace = (f) => ({
  name: f.properties.name,
  sub: f.properties.full_address || f.properties.place_formatted || '',
  lngLat: f.geometry.coordinates,
  id: f.properties.mapbox_id,
});

// Category search: along the remaining route during a trip (within ~8 min of detour),
// topped up with the nearest ones around the car.
async function searchCategory(cat) {
  if (!canUseOnline('Search')) return [];
  const base = `https://api.mapbox.com/search/searchbox/v1/category/${cat.id}?limit=8&access_token=${TOKEN}`;
  let list = [];
  if (trip && trip.route.length - car.d > 300) {
    try {
      const line = polyline6(routeAhead(100));
      const j = await (await fetch(`${base}&sar_type=isochrone&time_deviation=8&route_geometry=polyline6&route=${encodeURIComponent(line)}`)).json();
      list = (j.features || []).map(toPlace);
    } catch { /* fall back to nearby */ }
  }
  if (list.length < 4) {
    const j = await (await fetch(`${base}&proximity=${car.ll[0]},${car.ll[1]}`)).json();
    for (const p of (j.features || []).map(toPlace)) if (!list.some((q) => q.id === p.id)) list.push(p);
  }
  return list.slice(0, 8).sort((a, b) => Math.hypot(...toXY(a.lngLat, car.ll)) - Math.hypot(...toXY(b.lngLat, car.ll)));
}

function tickClock() { $('clock').textContent = fmtClock(new Date()); }

let toastTimer = 0;
function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

let hintHidden = false;
function hideHint() {
  if (hintHidden) return;
  hintHidden = true;
  $('hint').classList.add('gone');
}

/* ───────────────────────── search UI ───────────────────────── */
let searchTimer = 0, searchSeq = 0;
function renderResults(list, title = '') {
  const box = $('results');
  const head = title ? `<div class="head">${escapeHtml(title)}</div>` : '';
  if (!list.length) { box.innerHTML = `${head}<div class="empty">No matches</div>`; box.classList.remove('hidden'); return; }
  const mode = pickFor ? 'pick' : 'go';
  box.innerHTML = head + list.map((p, i) => `
    <div class="res-wrap">
      <button class="res" data-i="${i}" data-a="${mode}">
        <svg viewBox="0 0 24 24"><path d="M12 21s6-5.3 6-11a6 6 0 0 0-12 0c0 5.7 6 11 6 11z"/><circle cx="12" cy="10" r="2.2"/></svg>
        <span><b>${escapeHtml(p.name)}</b><small>${escapeHtml(p.sub)}</small></span>
        <em>${fmtDist(Math.hypot(...toXY(p.lngLat, car.ll)))}</em>
      </button>
      ${trip && !pickFor ? `<button class="res-act" data-i="${i}" data-a="stop">Add stop</button>` : ''}
    </div>`).join('');
  box.classList.remove('hidden');
  box.onclick = (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const p = list[+b.dataset.i];
    if (b.dataset.a === 'pick') savePlace(pickFor, p);
    else if (b.dataset.a === 'stop') { closeResults(); stopEditing(); addStop(p); }
    else navigateTo(p);
  };
}
function closeResults() { $('results').classList.add('hidden'); }

// Android back button: close whatever is open on top; with nothing open, send the app
// to the background (navigation keeps its state) instead of quitting mid-trip.
function bindBackButton() {
  if (!Native.app) return;
  Native.app.addListener('backButton', () => {
    if (!$('carSheet').classList.contains('hidden')) closeCars();
    else if (!$('offlineSheet').classList.contains('hidden')) closeOffline();
    else if (!$('settings').classList.contains('hidden')) closeSettings();
    else if (!$('moreMenu').classList.contains('hidden')) $('moreMenu').classList.add('hidden');
    else if (!$('results').classList.contains('hidden') || document.activeElement === $('search')) {
      $('search').blur(); closeResults(); stopEditing();
    } else Native.app.minimizeApp();
  });
  document.body.classList.add('native');
}

// Updates from the GitHub releases: automatic unless turned off, and never mid-drive.
let updater = null;
function startAppUpdates() {
  if (!UPDATES_SUPPORTED) return;
  updater = startUpdater({
    busy: () => !!trip,
    auto: () => settings.autoUpdate,
    toast,
    onState: (s) => { $('appVersion').textContent = describeUpdate(s); },
  });
  $('checkUpdate').onclick = () => updater.check(true);
}

/* ───────────────────────── UI wiring ───────────────────────── */
// Keep the on-map controls on screen and out of each other's way at any screen size: the
// camera buttons fit between the top-right buttons and the trip card (wrapping into a second
// column when there isn't room), and the map credit, drive-time legend and search results
// stay clear of the card.
// How far the chase camera lifts the car so the trip card doesn't cover it (short screens,
// like a phone turned sideways). Set by fitHud; 0 when the card is out of the way.
let carLift = 0;
function liftFor(H, padTop) {
  const c = carLift && carLift.top;
  if (!c) return 0;
  // The car sits midway between the top padding and the bottom: keep it ~40 px above the card.
  return Math.max(0, H + padTop - 2 * (c - 40));
}

function fitHud() {
  placeCard();
  const vp = $('viewport').getBoundingClientRect();
  const H = vp.height, W = vp.width;
  const rect = (id) => { const el = $(id); if (!el || el.classList.contains('hidden') || !el.offsetParent) return null; const r = el.getBoundingClientRect(); return { top: r.top - vp.top, bottom: r.bottom - vp.top, left: r.left - vp.left, right: r.right - vp.left }; };
  const shown = rect('tripCard');
  $('viewport').style.setProperty('--cards-top', `${shown ? shown.top : H}px`);
  // Dragged up the screen: results and the menu open below it instead.
  const drop = !!shown && shown.top < H * 0.45;
  $('tripCard').classList.toggle('drop', drop);
  if (drop) $('viewport').style.setProperty('--below-card', `${H - shown.bottom}px`);
  // The buttons, map credit and legend only make room for the card when it sits at the bottom.
  const card = shown && shown.bottom > H - 60 ? shown : null;
  carLift = card && card.left < W / 2 && card.right > W / 2 ? { top: card.top } : 0;

  const cam = $('camctl');
  const kids = [...cam.children].filter((c) => c.offsetParent);
  const camW = Math.max(...kids.map((c) => c.offsetWidth || 0), 40);
  const need = kids.reduce((h, c) => h + c.offsetHeight, 0) + 8 * Math.max(0, kids.length - 1);
  const tr = rect('topright'), bl = rect('bl');
  let top = Math.max(12, (tr?.bottom ?? 0) + 10);
  if (bl && bl.top < H / 2 && bl.right > W - 16 - camW - 8) top = Math.max(top, bl.bottom + 10);
  // Width of the buttons when they fill a band of height h (one column, or more side by side).
  const widthIn = (h) => { const cols = Math.max(1, Math.ceil(need / Math.max(40, h))); return cols * camW + (cols - 1) * 8; };
  let bottom = H - 40;                                       // clear of the map credit
  if (card && card.top < bottom && card.right > W - 16 - widthIn(bottom - top) - 8) bottom = Math.min(bottom, card.top - 10);
  cam.style.top = `${top}px`;
  cam.style.height = `${Math.max(48, bottom - top)}px`;

  // The turn banner shrinks to stay clear of the buttons at the top right.
  const turn = $('turn');
  turn.style.maxWidth = '';
  const tb = rect('turn');
  if (tb && bl && bl.top < tb.bottom && bl.bottom > tb.top && bl.left < tb.right + 10) turn.style.maxWidth = `${Math.max(180, bl.left - 10 - tb.left)}px`;

  const attrib = document.querySelector('.mapboxgl-ctrl-bottom-right');
  const under = card && card.right > W - 60;
  if (attrib) attrib.style.bottom = under ? `${H - card.top + 6}px` : '';
  $('driveLegend').style.bottom = card ? `${H - card.top + 10}px` : '';
}

// The trip card ("Where are you going?" and the trip under way) can be dragged anywhere and
// hidden with the eye at its corner. Its place is kept as fractions of the screen, measured
// from whichever edge it's nearer, so it stays put across rotations and when it grows.
function placeCard() {
  const cards = $('cards'), V = $('viewport').getBoundingClientRect(), p = settings.cardPos;
  cards.classList.toggle('stowed', !!settings.cardHidden);
  const show = $('cardShow');
  show.classList.toggle('hidden', !settings.cardHidden);
  if (settings.cardHidden) {
    const q = settings.cardShowPos || { x: 0.5, y: 1 };
    show.style.left = `${clamp(q.x * V.width - 20, 8, V.width - 48)}px`;
    show.style.top = `${clamp(q.y * V.height - 20, 8, V.height - 48)}px`;
  }
  if (!p) { Object.assign(cards.style, { left: '', top: '', bottom: '', transform: '' }); return; }
  const w = cards.offsetWidth, h = cards.offsetHeight;
  const left = clamp(p.x * V.width, 8, Math.max(8, V.width - w - 8));
  if (p.top != null) {
    Object.assign(cards.style, { left: `${left}px`, top: `${clamp(p.top * V.height, 8, Math.max(8, V.height - h - 8))}px`, bottom: 'auto', transform: 'none' });
  } else {
    Object.assign(cards.style, { left: `${left}px`, top: 'auto', bottom: `${clamp(p.bottom * V.height, 8, Math.max(8, V.height - h - 8))}px`, transform: 'none' });
  }
}
function bindCardDrag() {
  const cards = $('cards'), card = $('tripCard'), vp = $('viewport');
  let drag = null;
  card.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    if (!e.target.closest('#cardGrip') && e.target.closest('input, button, a, label, .chip, .cat, .res, .menu, #results')) return;
    const r = cards.getBoundingClientRect(), V = vp.getBoundingClientRect();
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, l: r.left - V.left, t: r.top - V.top, on: false };
  });
  addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.on) {
      if (Math.hypot(dx, dy) < 6) return;
      drag.on = true;
      cards.classList.add('dragging');
      try { card.setPointerCapture(e.pointerId); } catch {}
    }
    const V = vp.getBoundingClientRect();
    Object.assign(cards.style, {
      left: `${clamp(drag.l + dx, 8, Math.max(8, V.width - cards.offsetWidth - 8))}px`,
      top: `${clamp(drag.t + dy, 8, Math.max(8, V.height - cards.offsetHeight - 8))}px`,
      bottom: 'auto', transform: 'none',
    });
    e.preventDefault();
  }, { passive: false });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.on) {
      const r = cards.getBoundingClientRect(), V = vp.getBoundingClientRect();
      const x = (r.left - V.left) / V.width, top = r.top - V.top, bottom = V.bottom - r.bottom;
      setSetting('cardPos', top + r.height / 2 < V.height / 2 ? { x, top: top / V.height } : { x, bottom: bottom / V.height });
      cards.classList.remove('dragging');
      dragEnded = performance.now();
      fitHud();
    }
    drag = null;
  };
  // a drag isn't a tap on whatever it ended over
  let dragEnded = -1e9;
  addEventListener('click', (c) => { if (performance.now() - dragEnded < 350) { c.stopPropagation(); c.preventDefault(); } }, { capture: true });
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  $('cardGrip').addEventListener('dblclick', () => { setSetting('cardPos', null); fitHud(); });
  $('cardHide').addEventListener('click', (e) => {
    e.stopPropagation();
    const r = $('cardHide').getBoundingClientRect(), V = vp.getBoundingClientRect();
    setSetting('cardShowPos', { x: (r.left + r.width / 2 - V.left) / V.width, y: (r.top + r.height / 2 - V.top) / V.height });
    setSetting('cardHidden', true);
    fitHud();
  });
  $('cardShow').addEventListener('click', () => { setSetting('cardHidden', false); fitHud(); });
}

function bindUI() {
  bindCardDrag();
  fitHud();
  addEventListener('resize', fitHud);
  const ro = new ResizeObserver(() => fitHud());
  for (const id of ['cards', 'tripCard', 'bl', 'topright', 'camctl']) ro.observe($(id));
  map.on('load', fitHud);
  bindBackButton();
  renderChips();
  renderCats();
  updateModeButton();
  updateVoiceButton();
  updateUnits();
  $('chips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (b) navigateTo(chipList[+b.dataset.i]);
  });
  $('cats').addEventListener('click', async (e) => {
    const b = e.target.closest('.cat');
    if (!b) return;
    const cat = CATEGORIES[+b.dataset.i];
    const seq = ++searchSeq;
    renderResults([], `Searching ${cat.label.toLowerCase()}…`);
    try {
      const list = await searchCategory(cat);
      if (seq === searchSeq) renderResults(list, `${cat.label} ${trip ? 'along your route' : 'nearby'}`);
    } catch { toast('Search failed'); }
  });

  const input = $('search');
  input.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = input.value.trim();
    if (q.length < 3) { closeResults(); return; }
    searchTimer = setTimeout(async () => {
      const seq = ++searchSeq;
      try {
        const list = await searchPlaces(q);
        if (seq === searchSeq) renderResults(list);
      } catch { toast('Search failed'); }
    }, 300);
  });
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') { input.blur(); closeResults(); stopEditing(); }
    if (e.key === 'Enter') {
      const q = input.value.trim();
      if (!q) return;
      clearTimeout(searchTimer);
      const seq = ++searchSeq;
      try {
        const list = await searchPlaces(q);
        if (seq !== searchSeq) return;
        if (!list.length) renderResults(list);
        else if (pickFor) savePlace(pickFor, list[0]);
        else navigateTo(list[0]);
      } catch { toast('Search failed'); }
    }
  });
  $('searchX').onclick = (e) => { e.preventDefault(); stopEditing(); };
  $('etaMain').onclick = editDestination;
  $('mChange').onclick = editDestination;
  $('btnMode').onclick = () => setDriveMode(driveMode === 'gps' ? 'sim' : 'gps');
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#tripCard') && !e.target.closest('#results')) { closeResults(); stopEditing(); }
    if (!e.target.closest('#moreMenu') && !e.target.closest('#btnMore')) $('moreMenu').classList.add('hidden');
  });

  $('btnEnd').onclick = endTrip;
  $('btnOverview').onclick = routeOverview;
  $('btnGo').onclick = startNavigation;
  $('btnMore').onclick = () => $('moreMenu').classList.toggle('hidden');
  $('mReroute').onclick = () => { $('moreMenu').classList.add('hidden'); rerouteTrip(); };
  $('mFind').onclick = editDestination;
  $('mShare').onclick = shareEta;

  // Settings sheet
  $('btnSettings').onclick = openSettings;
  $('setClose').onclick = closeSettings;
  $('settings').addEventListener('click', (e) => {
    if (e.target === $('settings')) return closeSettings();
    const tog = e.target.closest('.tog');
    if (tog) return setSetting(tog.dataset.k, !settings[tog.dataset.k]);
    const seg = e.target.closest('.seg button');
    if (seg) return setSetting(seg.parentElement.dataset.k, seg.dataset.v);
  });
  $('setHome').onclick = () => pickPlace('home');
  $('setWork').onclick = () => pickPlace('work');
  $('clearRecents').onclick = () => { localStorage.removeItem(RECENT_KEY); renderChips(); toast('Recent destinations cleared'); };
  $('setPerception').onclick = () => {
    const typed = prompt("comma's IP address (on the comma: Settings → Network → Advanced → IP Address).\nLeave empty to turn it off.",
      settings.perceptionUrl ? streamLabel(settings.perceptionUrl) : '');
    if (typed == null) return;
    const url = streamUrl(typed);
    if (typed.trim() && !url) { toast("That doesn't look like an address", 2500); return; }
    setSetting('perceptionUrl', url);
    if (url) toast(`Connecting to ${streamLabel(url)}…`, 2000);
  };
  $('setToken').onclick = () => { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(OFFLINE_ONLY_KEY); location.reload(); };
  $('btnVoice').onclick = () => { setSetting('voice', !settings.voice); toast(settings.voice ? 'Voice guidance on' : 'Voice guidance muted', 1400); };

  document.addEventListener('visibilitychange', updateWakeLock);
  setInterval(applyPreset, 60000);

  $('btnRecenter').onclick = recenter;
  $('btnCam').onclick = cycleCam;
  const zoomBy = (z) => {
    if (cam.mode === 'explore') map.easeTo({ zoom: map.getZoom() + z, duration: 300 });
    else { cam.tZoom = clamp(cam.tZoom + z, ZOOM_MIN, 23); updateRecenter(); }
  };
  $('btnZoomIn').onclick = () => zoomBy(0.5);
  $('btnZoomOut').onclick = () => zoomBy(-0.5);
  $('btnPlay').onclick = togglePlay;
  $('btnSpeed').onclick = () => {
    simMul = simMul >= 8 ? 1 : simMul * 2;
    $('btnSpeed').textContent = `${simMul}×`;
  };
  $('btnExplore').onclick = () => (cam.mode === 'explore' ? recenter() : enterExplore());
  $('btnLight').onclick = cyclePreset;
  $('btnLocate').onclick = useMyLocation;

  setTimeout(hideHint, 12000);
}

/* ───────────────────────── offline maps ───────────────────────── */
// Downloaded states (Android app). The map switches to them when there's no internet
// (or always, per settings); search and new routes still need a connection.
let mapMode = 'online';          // which style the map is showing: 'online' | 'offline'
let offlineRegions = [];         // [{ id, name, bytes, maxzoom, bounds, downloaded }]
let offlineFree = 0;
const offlineActive = new Map(); // id → { phase, done, total }
const offlinePlans = new Map();  // id → { bytes, maxzoom } | 'checking'
let offlineFilter = '';
let confirmDelete = null;

async function refreshRegions() {
  if (!OfflineMaps) return;
  try {
    const r = await OfflineMaps.list();
    offlineRegions = r.regions || [];
    offlineFree = r.freeBytes || 0;
    offlineActive.clear();
    for (const a of r.active || []) offlineActive.set(a.id, a);
  } catch (err) { console.warn('Offline maps unavailable', err); }
}

function wantMapMode() {
  if (!TOKEN) return 'offline';
  if (!OFFLINE_SUPPORTED || !offlineRegions.length) return 'online';
  if (settings.mapData !== 'auto') return settings.mapData;
  return navigator.onLine ? 'online' : 'offline';
}

function offlineMaxZoom() {
  return offlineRegions.length ? Math.min(15, ...offlineRegions.map((r) => r.maxzoom)) : 15;
}

async function styleFor(mode) {
  return mode === 'offline' ? offlineStyle(offlineMaxZoom()) : loadStyle();
}

// Swap the map's style; onStyleLoad puts the route, car and markers back on top.
let styleSwitch = Promise.resolve();
function setMapMode(mode, { force = false, quiet = false } = {}) {
  styleSwitch = styleSwitch.then(async () => {
    if (!map || (mode === mapMode && !force)) return;
    const style = await styleFor(mode);
    mapMode = mode;
    map.setStyle(style, { diff: false });
    if (!quiet) toast(mode === 'offline' ? 'No internet · showing your downloaded maps' : 'Live map', 2600);
    syncOfflineUI();
  });
  return styleSwitch;
}
const checkMapMode = () => setMapMode(wantMapMode());

function canUseOnline(what) {
  if (!TOKEN) { toast(`${what} needs a Mapbox token · add one in Settings`, 3200); return false; }
  if (!navigator.onLine) { toast(`${what} needs internet · your downloaded maps still work`, 3200); return false; }
  return true;
}

function openOffline() {
  closeSettings();
  $('offlineSheet').classList.remove('hidden');
  refreshRegions().then(renderOffline);
  renderOffline();
}
function closeOffline() { $('offlineSheet').classList.add('hidden'); }

function syncOfflineUI() {
  const used = offlineRegions.reduce((a, r) => a + r.bytes, 0);
  $('offlineSummary').textContent = !OFFLINE_SUPPORTED ? 'In the Android app'
    : offlineRegions.length ? `${offlineRegions.length} state${offlineRegions.length > 1 ? 's' : ''} · ${fmtBytes(used)}` : 'None yet';
  $('openOffline').disabled = !OFFLINE_SUPPORTED;
}

function renderOffline() {
  syncOfflineUI();
  const used = offlineRegions.reduce((a, r) => a + r.bytes, 0);
  $('offStorage').textContent = `${fmtBytes(used)} used · ${fmtBytes(offlineFree)} free on this device`;
  const here = new Set(statesAt(car.ll).slice(0, 1).map((s) => s.id));
  const have = new Map(offlineRegions.map((r) => [r.id, r]));
  const q = offlineFilter.trim().toLowerCase();
  const rank = (s) => (offlineActive.has(s.id) ? 0 : here.has(s.id) ? 1 : have.has(s.id) ? 2 : 3);
  const list = STATES
    .filter((s) => !q || s.name.toLowerCase().includes(q) || s.id === q)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  $('offList').innerHTML = list.map((s) => {
    const r = have.get(s.id), a = offlineActive.get(s.id), plan = offlinePlans.get(s.id);
    let sub = '', btn = '', cls = 'link', act = '', bar = '';
    if (a) {
      const pct = a.total ? Math.floor((a.done / a.total) * 100) : 0;
      sub = a.phase === 'waiting' ? `${pct}% · ${a.note || 'Waiting for a connection'}`
        : a.phase === 'downloading' ? `Downloading ${pct}% · ${fmtBytes(a.done)} of ${fmtBytes(a.total)}` : 'Reading map index…';
      bar = `<i class="bar"><span style="width:${pct}%"></span></i>`;
      btn = 'Cancel'; act = 'cancel';
    } else if (r) {
      sub = `${fmtBytes(r.bytes)} · ${new Date(r.downloaded).toLocaleDateString([], { month: 'short', day: 'numeric' })}${r.maxzoom < 15 ? ' · less street detail' : ''}`;
      btn = confirmDelete === s.id ? 'Delete?' : 'Delete'; act = 'delete'; cls = 'link danger';
    } else if (plan === 'checking') {
      sub = 'Checking size…'; btn = '…'; act = '';
    } else if (plan) {
      sub = `${fmtBytes(plan.bytes)} to download${plan.maxzoom < 15 ? ' · less street detail (large state)' : ''}`;
      btn = `Download ${fmtBytes(plan.bytes)}`; act = 'download'; cls = 'link primary';
    } else {
      btn = 'Download'; act = 'plan';
    }
    if (here.has(s.id)) sub = `<em>You're here</em>${sub ? ` · ${sub}` : ''}`;
    return `<div class="off-row${r ? ' have' : ''}" data-id="${s.id}">
      <div class="off-txt"><b>${s.name}</b><small>${sub}</small>${bar}</div>
      <button class="${cls}" data-a="${act}"${act ? '' : ' disabled'}>${btn}</button></div>`;
  }).join('');
}

async function offlineAction(id, act) {
  const st = STATES.find((s) => s.id === id);
  const args = { id, name: st.name, bounds: st.bounds, maxzoom: 15 };
  if (act === 'plan') {
    if (!navigator.onLine) return toast('Connect to the internet to download maps');
    offlinePlans.set(id, 'checking'); renderOffline();
    try {
      const p = await OfflineMaps.plan(args);
      offlinePlans.set(id, p); offlineFree = p.freeBytes;
      if (p.bytes > p.freeBytes - 2e8) toast(`Not enough space for ${st.name} (${fmtBytes(p.bytes)})`, 3200);
    } catch (err) { offlinePlans.delete(id); toast(`Couldn't check ${st.name}: ${err.message || err}`, 3200); }
    renderOffline();
  } else if (act === 'download') {
    offlineActive.set(id, { id, name: st.name, phase: 'checking', done: 0, total: 0 });
    offlinePlans.delete(id);
    renderOffline(); updateWakeLock();
    try { await OfflineMaps.download(args); } catch (err) { offlineActive.delete(id); toast(String(err.message || err)); renderOffline(); }
  } else if (act === 'cancel') {
    OfflineMaps.cancel({ id });
  } else if (act === 'delete') {
    if (confirmDelete !== id) {
      confirmDelete = id; renderOffline();
      setTimeout(() => { if (confirmDelete === id) { confirmDelete = null; renderOffline(); } }, 3000);
      return;
    }
    confirmDelete = null;
    await OfflineMaps.remove({ id });
    await refreshRegions();
    toast(`${st.name} removed`);
    renderOffline();
    if (mapMode === 'offline') setMapMode(wantMapMode(), { force: true, quiet: true });
  }
}

function bindOffline() {
  syncOfflineUI();
  $('openOffline').onclick = openOffline;
  $('offClose').onclick = closeOffline;
  $('offlineSheet').addEventListener('click', (e) => {
    if (e.target === $('offlineSheet')) return closeOffline();
    const b = e.target.closest('.off-row button');
    if (b && b.dataset.a) offlineAction(b.closest('.off-row').dataset.id, b.dataset.a);
  });
  $('offFilter').addEventListener('input', (e) => { offlineFilter = e.target.value; renderOffline(); });
  window.addEventListener('online', checkMapMode);
  window.addEventListener('offline', checkMapMode);
  if (!OfflineMaps) return;
  OfflineMaps.addListener('progress', (a) => {
    offlineActive.set(a.id, a);
    if (!$('offlineSheet').classList.contains('hidden')) renderOffline();
  });
  OfflineMaps.addListener('done', async ({ id }) => {
    offlineActive.delete(id);
    await refreshRegions();
    const name = STATES.find((s) => s.id === id)?.name || 'Map';
    toast(`${name} is downloaded · it works without internet now`, 3500);
    renderOffline(); updateWakeLock();
    if (mapMode === 'offline') setMapMode('offline', { force: true, quiet: true });
    else checkMapMode();
  });
  OfflineMaps.addListener('failed', ({ id, message, cancelled }) => {
    offlineActive.delete(id);
    toast(cancelled ? 'Download cancelled' : `Download failed: ${message}`, 3500);
    renderOffline(); updateWakeLock();
  });
  // First run without a token: there's nothing to show until a state is downloaded.
  if (!TOKEN && !offlineRegions.length) setTimeout(openOffline, 600);
}

/* ───────────────────────── main loop ───────────────────────── */
// The frame loop runs at about the quality preset's frame-rate cap (frames in between are
// skipped, which saves battery and heat), and feeds real frame times to auto quality.
// It draws every Nth screen refresh, never an uneven mix: 45 fps on a 60 Hz screen would
// alternate long and short frames, which looks like stutter whenever the view moves.
let lastT = performance.now(), lastRun = lastT, hudT = 0, skipped = 0;
const refreshes = [];
let refreshDt = 1 / 60;
function loop(t) {
  const raw = (t - lastT) / 1000;
  lastT = t;
  if (settings.quality === 'auto' && autoQuality.sample(raw)) applyQuality();
  // The screen's refresh interval: the shortest gap between frames lately.
  if (raw > 0.004 && raw < 0.1) { refreshes.push(raw); if (refreshes.length > 60) refreshes.shift(); refreshDt = Math.min(...refreshes); }
  const every = drawEvery(Q().fps, refreshDt);
  if (++skipped < every) { requestAnimationFrame(loop); return; }
  skipped = 0;
  const dt = clamp((t - lastRun) / 1000, 0, 0.1);
  lastRun = t;
  frame(dt);
  requestAnimationFrame(loop);
}
function frame(dt) {
  const sdt = playing ? dt * simMul : 0;
  sceneClock += driveMode === 'gps' ? dt : sdt;

  let dist = 0;
  if (driveMode === 'gps') dist = stepGps(dt);
  else if (trip) dist = stepSim(sdt);
  else car.braking = true;
  updateFlow(dt);
  if (traffic && trip) stepTraffic(sdt);
  updatePerception(dt);
  stepVoice();
  updateWeather(dt);
  stepWetFx();

  vehicles.ego?.update({ dist, steer: car.steer, brake: car.braking, lights: LIGHTING[preset].lights, blink: egoBlink() });
  updateRoads();
  refreshGreen(dt);
  refreshDriveTime(dt);
  updateCamera(dt);
  trimRoute();
  if (trip || cam.mode === 'orbit' || tracked.some((t) => t.visible) || opLines?.group.visible) map.triggerRepaint();

  hudT += dt;
  if (hudT > 0.1) { hudT = 0; updateHUD(); }
}

// Drive-time colours: around you whenever you're not driving a route (including while
// previewing one), fading in as you zoom out.
let driveT = 0;
function refreshDriveTime(dt) {
  if ((driveT -= dt) > 0 || !map) return;
  driveT = 1;
  const wanted = mapMode === 'online' && settings.driveTimeMap && (!trip || !!trip.preview || trip.arrived);
  driveTime?.update(gpsPos || car.ll, wanted);
  $('driveLegend').classList.toggle('hidden', !(wanted && driveTime?.data && map.getZoom() < 14.2));
}

/* ───────────────────────── start ───────────────────────── */
{
  const params = new URLSearchParams(location.search);
  const urlToken = params.get('token');
  if (urlToken) {
    localStorage.setItem(TOKEN_KEY, urlToken);
    history.replaceState(null, '', location.pathname);
  }
  TOKEN = localStorage.getItem(TOKEN_KEY);
  if (TOKEN || (OFFLINE_SUPPORTED && localStorage.getItem(OFFLINE_ONLY_KEY))) boot(); else showGate();
}
