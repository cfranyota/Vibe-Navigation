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

export const STALE_MS = 1500;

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
    this.state = 'off';      // 'off' | 'connecting' | 'live' | 'lost'
  }

  setUrl(url) {
    url = (url || '').trim();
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
    es.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      const f = parseFrame(msg);
      if (!f) return;
      this.frame = f;
      if (this.state !== 'live') this.setState('live');
    };
    es.onerror = () => { if (this.state === 'live') this.setState('lost'); };   // EventSource retries by itself
  }

  close() {
    this.es?.close();
    this.es = null;
    this.frame = null;
  }

  setState(s) {
    if (s === this.state) return;
    this.state = s;
    this.onStatus(s);
  }

  /** The latest frame if it's fresh, else null (then simulated traffic takes over). */
  latest(now = Date.now()) {
    const f = this.frame;
    if (!f || now - f.t > STALE_MS) {
      if (f && this.state === 'live') this.setState('lost');
      return null;
    }
    return f;
  }
}
