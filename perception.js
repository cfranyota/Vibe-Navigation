// Real perception input, kept apart from the simulated traffic so a real source can take
// over where it has data. Today that's openpilot (comma 3X / comma four): a small bridge
// on the device (tools/openpilot_bridge.py) streams what openpilot sees as JSON
// Server-Sent Events, and this module turns it into one neutral frame:
//
//   { t, vEgo, leads: [{ id, dRel, side, vRel, vLead, prob }], laneLines: [{ y, prob }] }
//
//   dRel   metres from our front bumper to the lead's rear bumper
//   side   metres to the right of our car's centre line (openpilot's yRel is left-positive)
//   vRel   lead speed minus ours (m/s); vLead its absolute speed
//   laneLines  where openpilot sees the lane lines, metres right of us, with confidence
//
// When the feed is off, silent for STALE_MS or reports nothing, the app falls back to
// simulated traffic only. Nothing here touches the map or three.js.

export const STALE_MS = 3000;        // older than this: simulated traffic takes over, quietly (phones on power-saving Wi-Fi go quiet for 1–3 s)
export const LOST_MS = 5000;         // nothing for this long: tell the user the signal is lost
export const UNREACHABLE_MS = 6000;  // never got through for this long: say we can't reach it
export const BRIDGE_PORT = 8089;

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
  // Lane lines: modelV2 gives 4 lines (far left, left, right, far right) as y samples ahead
  // (right-positive in openpilot's calibrated frame). Take each line's nearest sample.
  const laneLines = [];
  (mv?.laneLines || []).forEach((ln, i) => {
    const y = num(ln?.y?.[0]);
    if (y != null) laneLines.push({ y, prob: num(mv.laneLineProbs?.[i]) ?? 0 });
  });
  return { t: now, vEgo, leads, laneLines };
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
    const es = new EventSource(this.url);
    this.es = es;
    // A first attempt often fails and EventSource retries by itself a few seconds later,
    // so only say we can't reach the comma if nothing has arrived after UNREACHABLE_MS.
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.es === es && this.state === 'connecting') this.setState('unreachable');
    }, UNREACHABLE_MS);
    es.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      const f = parseFrame(msg);
      if (!f) return;
      this.frame = f;
      if (this.state !== 'live') this.setState('live');
    };
    // EventSource retries by itself. A drop while live shows up as missing data in latest().
    es.onerror = () => {};
  }

  close() {
    clearTimeout(this.timer);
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
