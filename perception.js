// Real perception input, kept apart from the simulated traffic so a real source can take
// over where it has data. Today that's openpilot (comma 3X / comma four): a small bridge
// on the device (tools/openpilot_bridge.py) streams what openpilot sees as JSON
// Server-Sent Events, and this module turns it into one neutral frame:
//
//   { t, vEgo, leads: [{ id, dRel, side, vRel, vLead, prob }],
//     laneLines: [{ y, prob, pts }], roadEdges: [{ y, std, pts }],
//     path: [[ahead, right], …] | null, lat: bool | null, long: bool | null,
//     sideCars: [{ id, dRel, side, sidePath, vRel }] }   radar cars in the lanes beside ours;
//     side is metres right of our car's centre line, sidePath metres right of openpilot's path
//     there (what to use when placing them along the road)
//
//   dRel   metres from our front bumper to the lead's rear bumper
//   side   metres to the right of our car's centre line (openpilot's yRel is left-positive)
//   vRel   lead speed minus ours (m/s); vLead its absolute speed
//   laneLines  where openpilot sees the lane lines: y metres right of us here, prob its
//              confidence, pts the curve ahead as [[ahead, right], …] in metres from the camera
//   roadEdges  the same for the edges of the road, with std (uncertainty, metres)
//
// When the feed is off, silent for STALE_MS or reports nothing, the app falls back to
// simulated traffic only. Nothing here touches the map or three.js.

export const STALE_MS = 3000;        // older than this: simulated traffic takes over, quietly (phones on power-saving Wi-Fi go quiet for 1–3 s)
export const LOST_MS = 5000;         // nothing for this long: tell the user the signal is lost
export const UNREACHABLE_MS = 6000;  // never got through for this long: say we can't reach it
export const BRIDGE_PORT = 8089;
export const RECONNECT_MS = 8000;    // nothing for this long: drop the connection and dial again

/**
 * What the user typed → the bridge's stream URL. Takes just the comma's IP address
 * ("192.168.43.1"), an address with a port ("192.168.43.1:9000"), or a full URL.
 * Returns '' for empty input (feed off).
 */
export function streamUrl(input) {
  let s = String(input ?? '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  let u;
  try { u = new URL(s); } catch { return ''; }
  if (!u.port && u.protocol === 'http:' && !/:\d+(\/|$)/.test(s.replace(/^https?:\/\//i, ''))) u.port = String(BRIDGE_PORT);
  if (u.pathname === '/' || u.pathname === '') u.pathname = '/stream';
  return u.toString();
}

/** The address to show for a stream URL: just the host when it's the bridge's usual one. */
export function streamLabel(url) {
  try {
    const u = new URL(url);
    return u.port === String(BRIDGE_PORT) && u.pathname === '/stream' ? u.hostname : url;
  } catch { return url || ''; }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Normalise one message. Accepts the bridge's openpilot-shaped message
 *   { radarState: { leadOne, leadTwo }, modelV2: { laneLines, laneLineProbs }, carState: { vEgo } }
 * or an already-neutral frame ({ leads: [...] }). Returns null for anything unusable.
 */
export function parseFrame(msg, now = Date.now()) {
  if (!msg || typeof msg !== 'object') return null;
  if (Array.isArray(msg.leads)) {
    const leads = msg.leads.map((l, i) => ({
      id: l.id ?? i, dRel: num(l.dRel), side: num(l.side) ?? 0, vRel: num(l.vRel) ?? 0,
      vLead: num(l.vLead), prob: num(l.prob) ?? 1,
    })).filter((l) => l.dRel != null && l.dRel > 0);
    return { t: now, vEgo: num(msg.vEgo), leads, laneLines: Array.isArray(msg.laneLines) ? msg.laneLines : [] };
  }
  const rs = msg.radarState, mv = msg.modelV2, cs = msg.carState;
  if (!rs && !mv && !cs) return null;
  const vEgo = num(cs?.vEgo);
  const leads = [];
  for (const [id, l] of [['one', rs?.leadOne], ['two', rs?.leadTwo]]) {
    if (!l || !l.status) continue;
    const dRel = num(l.dRel);
    if (dRel == null || dRel <= 0 || dRel > 200) continue;
    const vRel = num(l.vRel) ?? 0;
    leads.push({
      id, dRel, side: -(num(l.yRel) ?? 0), vRel,
      vLead: num(l.vLead) ?? (vEgo != null ? vEgo + vRel : null),
      prob: num(l.modelProb) ?? 1,
    });
  }
  // Lane lines: modelV2 gives 4 lines (far left, left, right, far right) and 2 road edges as
  // curves ahead (right-positive in openpilot's calibrated frame).
  const laneLines = [], roadEdges = [];
  (mv?.laneLines || []).forEach((ln, i) => {
    const c = curvePts(ln);
    if (c) laneLines.push({ y: c.y, prob: num(mv.laneLineProbs?.[i]) ?? 0, pts: c.pts });
  });
  (mv?.roadEdges || []).forEach((ln, i) => {
    const c = curvePts(ln);
    if (c) roadEdges.push({ y: c.y, std: num(mv.roadEdgeStds?.[i]) ?? 1, pts: c.pts });
  });
  // The path openpilot plans to drive, and whether it is steering (lat) and controlling
  // speed (long) right now; null when the bridge doesn't say (older bridges).
  const path = mv?.position ? curvePts(mv.position)?.pts ?? null : null;
  const cc = msg.carControl;
  const flag = (v) => (typeof v === 'boolean' ? v : null);
  const sideCars = [];
  for (const c of Array.isArray(msg.radarTracks) ? msg.radarTracks : []) {
    const dRel = num(c?.dRel), y = num(c?.yRel);
    if (dRel == null || y == null || dRel <= 0 || dRel > 200) continue;
    const side = -y;   // openpilot: left-positive
    sideCars.push({ id: c.id ?? sideCars.length, dRel, side, sidePath: side - pathRightAt(path, dRel + RADAR_TO_COMMA), vRel: num(c.vRel) ?? 0 });
  }
  return { t: now, vEgo, leads, laneLines, roadEdges, path, lat: flag(cc?.latActive), long: flag(cc?.longActive), sideCars };
}

// {x: [...], y: [...]} → { y (nearest), pts: [[ahead, right], …] } with only usable points.
// Older bridges sent y alone: that gives a single point and no curve.
function curvePts(ln) {
  const ys = Array.isArray(ln?.y) ? ln.y : [], xs = Array.isArray(ln?.x) ? ln.x : [];
  const pts = [];
  for (let i = 0; i < ys.length && i < xs.length; i++) {
    const x = num(xs[i]), y = num(ys[i]);
    if (x != null && y != null && (!pts.length || x > pts[pts.length - 1][0])) pts.push([x, y]);
  }
  const y = num(ys[0]);
  return y == null ? null : { y, pts };
}

/**
 * A flat ribbon along a curve in the car's own frame (X right, Y forward, metres), as
 * triangle-strip vertices [x, y] pairs: left/right edge at each point, `width` apart.
 * `pts` are [ahead, right] pairs. Returns a Float32Array of 2 * pts.length * 2 numbers.
 */
export function ribbonStrip(pts, width) {
  const n = pts.length, out = new Float32Array(n * 4), hw = width / 2;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let fx = b[1] - a[1], fy = b[0] - a[0];               // direction along the curve in (X, Y)
    const L = Math.hypot(fx, fy) || 1; fx /= L; fy /= L;
    const nx = fy, ny = -fx;                               // its right-hand normal
    const X = pts[i][1], Y = pts[i][0];
    out[i * 4] = X - nx * hw; out[i * 4 + 1] = Y - ny * hw;
    out[i * 4 + 2] = X + nx * hw; out[i * 4 + 3] = Y + ny * hw;
  }
  return out;
}

const RADAR_TO_COMMA = 1.5;   // the radar is in the front bumper, the comma at the windscreen

/** openpilot's path ([[ahead, right], …]) at `x` metres ahead of the comma; 0 without one. */
export function pathRightAt(pts, x) {
  if (!pts || !pts.length) return 0;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i][0] >= x) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      return y0 + (y1 - y0) * Math.min(1, Math.max(0, (x - x0) / (x1 - x0 || 1)));
    }
  }
  return x <= pts[0][0] ? pts[0][1] : pts[pts.length - 1][1];
}

/** Path colour while openpilot controls speed: red when stopped, through orange and yellow,
 *  to green at GREEN_AT m/s (35 mph) and faster. Returns HSL hue in degrees (0 red … 120 green). */
export const GREEN_AT = 35 * 0.44704;
export const speedHue = (v) => 120 * Math.min(1, Math.max(0, (v ?? 0) / GREEN_AT));

/** Cut a path ([[ahead, right], …]) to run from `from` to `to` metres ahead, interpolating the ends. */
export function cutPath(pts, from, to) {
  if (!pts || pts.length < 2 || !(to > from)) return null;
  const at = (x) => {
    for (let i = 1; i < pts.length; i++) {
      if (pts[i][0] >= x) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], k = (x - x0) / (x1 - x0 || 1);
        return [x, y0 + (y1 - y0) * Math.min(1, Math.max(0, k))];
      }
    }
    return null;
  };
  const a = at(from), b = at(to) ?? pts[pts.length - 1];
  if (!a || b[0] <= a[0]) return null;
  const out = [a];
  for (const p of pts) if (p[0] > from && p[0] < b[0]) out.push(p);
  out.push(b);
  // openpilot's points are sparse far out: add some so the ribbon bends smoothly
  const fine = [out[0]];
  for (let i = 1; i < out.length; i++) {
    const [x0, y0] = out[i - 1], [x1, y1] = out[i], n = Math.ceil((x1 - x0) / 2);
    for (let j = 1; j <= n; j++) fine.push([x0 + (x1 - x0) * j / n, y0 + (y1 - y0) * j / n]);
  }
  return fine;
}

/**
 * Connects to the bridge and keeps the latest frame. `url` is the bridge's stream URL,
 * e.g. http://192.168.43.1:8089/stream (comma's hotspot address). Reconnects by itself.
 */
export class PerceptionFeed {
  constructor({ onStatus = () => {} } = {}) {
    this.url = '';
    this.frame = null;
    this.es = null;
    this.onStatus = onStatus;
    this.state = 'off';      // 'off' | 'connecting' | 'unreachable' | 'live' | 'lost'
  }

  setUrl(url) {
    url = streamUrl(url);
    if (url === this.url) return;
    this.url = url;
    this.close();
    if (url) this.open();
    else this.setState('off');
  }

  open() {
    if (typeof EventSource === 'undefined') { this.setState('off'); return; }
    this.setState('connecting');
    this.dial();
    // A first attempt often fails and EventSource retries by itself a few seconds later,
    // so only say we can't reach the comma if nothing has arrived after UNREACHABLE_MS.
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.es && this.state === 'connecting') this.setState('unreachable');
    }, UNREACHABLE_MS);
    // EventSource only retries when the connection closes. If the comma vanishes from the
    // network (car switched off, Wi-Fi out of range) the connection can hang open with
    // nothing coming, so after RECONNECT_MS of silence start a fresh one.
    clearInterval(this.watch);
    this.watch = setInterval(() => {
      if (!this.es) return;
      if (this.es.readyState === 2 || Date.now() - this.heard > RECONNECT_MS) this.dial();
    }, 2000);
  }

  dial() {
    this.es?.close();
    const es = new EventSource(this.url);
    this.es = es;
    this.heard = Date.now();
    es.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      const f = parseFrame(msg);
      if (!f) return;
      this.heard = Date.now();
      this.frame = f;
      if (this.state !== 'live') this.setState('live');
    };
    // EventSource retries by itself. A drop while live shows up as missing data in latest().
    es.onerror = () => {};
  }

  close() {
    clearTimeout(this.timer);
    clearInterval(this.watch);
    this.es?.close();
    this.es = null;
    this.frame = null;
  }

  setState(s) {
    if (s === this.state) return;
    this.state = s;
    this.onStatus(s);
  }

  /**
   * The latest frame if it's fresh, else null (then simulated traffic takes over).
   * A short gap (the phone busy for a moment) only hands back to simulated traffic;
   * the user is told the signal is lost only after LOST_MS without data.
   */
  latest(now = Date.now()) {
    const f = this.frame;
    if (f && this.state === 'live' && now - f.t > LOST_MS) this.setState('lost');
    return !f || now - f.t > STALE_MS ? null : f;
  }
}
