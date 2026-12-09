#!/usr/bin/env python3
"""Stream what openpilot sees to Vibe Navigation, as Server-Sent Events.

Easiest: install and auto-start it on the comma device (comma 3X / comma four) with one
command over SSH (see tools/install_bridge.sh):

    curl -fsSL https://raw.githubusercontent.com/cfranyota/Vibe-Navigation/main/tools/install_bridge.sh | bash

or run it by hand:

    python3 openpilot_bridge.py              # serves http://<device>:8089/stream

then in the app: Settings -> comma / openpilot -> Connect, and type the comma's IP address.

Without a comma, `python3 openpilot_bridge.py --demo` sends a made-up lead car that
drifts closer and further away, so the app's side can be tried on any computer.

Only the Python standard library is used, plus openpilot's own `cereal` when not in demo
mode. Each event is one JSON object:

    {"radarState": {"leadOne": {...}, "leadTwo": {...}},
     "modelV2": {"laneLines": [{"x": [...], "y": [...]}, ...], "laneLineProbs": [...],
                 "roadEdges": [{"x": [...], "y": [...]}, ...], "roadEdgeStds": [...],
                 "position": {"x": [...], "y": [...]}},
     "carControl": {"latActive": ..., "longActive": ...},
     "radarTracks": [{"id": ..., "dRel": ..., "yRel": ..., "vRel": ...}, ...],
     "carState": {"vEgo": ...}}

radarTracks are other cars the radar sees in the lanes beside ours (from openpilot's radarTracks, called liveTracks before), one
entry per car, nearest first; the leads in radarState are left out.

position is the path openpilot plans to drive. carControl says whether it is steering
(latActive, lane keeping) and controlling speed (longActive) right now.

Lane lines, road edges and the path are curves out to LINE_RANGE metres ahead: x metres ahead of
the camera, y metres to the right.

Field meanings follow openpilot's cereal schema (dRel metres ahead, yRel metres to the
LEFT, vRel m/s). The app's perception.js converts them.
"""
import argparse
import json
import math
import os
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

RATE_HZ = 10
LINE_RANGE = 100.0   # metres of lane line / road edge to send


def curve(line):
    """One modelV2 XYZTData curve as {"x": [...], "y": [...]}, trimmed to LINE_RANGE."""
    xs, ys = list(line.x), list(line.y)
    n = len([x for x in xs if x <= LINE_RANGE]) or min(len(xs), 2)
    return {"x": [round(float(x), 2) for x in xs[:n]], "y": [round(float(y), 3) for y in ys[:n]]}

latest = {"msg": None}
lock = threading.Lock()


def lead_present(ld):
    """Is this lead real? Newer openpilot (and sunnypilot) call it `present`, older ones `status`."""
    for name in ("present", "status"):
        try:
            return bool(getattr(ld, name))
        except (AttributeError, Exception):
            continue
    return False


def lead_dict(ld):
    return {
        "dRel": float(ld.dRel), "yRel": float(ld.yRel), "vRel": float(ld.vRel),
        "vLead": float(ld.vLead), "status": lead_present(ld), "modelProb": float(ld.modelProb),
    }


RADAR_TO_CAMERA = 1.52   # openpilot: the camera's lead distance is measured from ~1.5 m further back
LOG_EVERY = 10.0         # seconds between one-line summaries in the log (for troubleshooting)


def model_lead(mv):
    """The camera model's nearest lead car, in radarState's terms, or None."""
    leads = list(getattr(mv, "leadsV3", []) or [])
    if not leads:
        return None
    ld = leads[0]
    if float(ld.prob) < 0.5 or not len(ld.x):
        return None
    return {
        "dRel": float(ld.x[0]) - RADAR_TO_CAMERA, "yRel": -float(ld.y[0]), "vRel": 0.0,
        "vLead": float(ld.v[0]), "status": True, "modelProb": float(ld.prob), "source": "model",
    }


# Radar cars in the lanes beside ours.
SIDE_MIN_Y = 1.8      # m from our path: closer than this is our own lane (radarState's leads cover it)
SIDE_MAX_Y = 7.5      # two lanes each side
SIDE_MAX_D = 120.0
SIDE_MAX = 6
MOVING_MS = 2.0       # a radar point counts as a car once it has moved faster than this...
MOVING_KEEP = 30.0    # ...and keeps counting (stopped at a light) for this long after
moved_at = {}         # radar trackId -> when it was last seen moving
RADAR_SVC = None      # the service with the radar's raw tracks on this device (set at start)


def path_right_at(path, d):
    """openpilot's planned path (right-positive) at d metres ahead; 0 without one."""
    xs, ys = path.get("x") or [], path.get("y") or []
    for i in range(1, min(len(xs), len(ys))):
        if xs[i] >= d:
            k = (d - xs[i - 1]) / ((xs[i] - xs[i - 1]) or 1)
            return ys[i - 1] + (ys[i] - ys[i - 1]) * min(1.0, max(0.0, k))
    return ys[-1] if ys else 0.0


def side_cars(points, v_ego, leads, path, now):
    """Radar points -> cars in the next lanes. points: [(trackId, dRel, yRel left-positive, vRel)]."""
    keep = []
    for tid, d, y, vrel in points:
        if abs(v_ego + vrel) > MOVING_MS:
            moved_at[tid] = now
        if not (0 < d < SIDE_MAX_D) or now - moved_at.get(tid, -1e9) > MOVING_KEEP:
            continue
        off = -y - path_right_at(path, d)            # metres right of where we'll be driving
        if not (SIDE_MIN_Y <= abs(off) <= SIDE_MAX_Y):
            continue
        if any(ld.get("status") and abs(d - ld["dRel"]) < 5 and abs(y - ld["yRel"]) < 1.5 for ld in leads):
            continue
        keep.append([tid, d, y, vrel, 1])
    # a car gives the radar one to three points: merge points close together into one car
    keep.sort(key=lambda p: p[1])
    cars = []
    for p in keep:
        for c in cars:
            if abs(p[1] - c[1]) < 4 and abs(p[2] - c[2] / c[4]) < 1.6:
                c[2] += p[2]; c[3] += p[3]; c[4] += 1
                break
        else:
            cars.append(list(p))
    for tid in [t for t, at in moved_at.items() if now - at > 2 * MOVING_KEEP]:
        del moved_at[tid]
    return [{"id": c[0], "dRel": round(c[1], 2), "yRel": round(c[2] / c[4], 2), "vRel": round(c[3] / c[4], 2)}
            for c in cars[:SIDE_MAX]]


def radar_points(lt):
    """liveTracks as (trackId, dRel, yRel, vRel): newer openpilot sends RadarData.points,
    older a plain list of tracks."""
    try:
        pts = lt.points
    except Exception:
        pts = lt
    out = []
    for p in pts:
        if not getattr(p, "measured", True):
            continue
        out.append((int(p.trackId), float(p.dRel), float(p.yRel), float(p.vRel)))
    return out


OPENPILOT_DIR = "/data/openpilot"


def openpilot_loop():
    # openpilot's own message library lives in its folder, not next to this script.
    if os.path.isdir(OPENPILOT_DIR) and OPENPILOT_DIR not in sys.path:
        sys.path.insert(0, OPENPILOT_DIR)
    try:  # only on the comma device
        import cereal.messaging as messaging
    except ImportError:  # newer openpilot and sunnypilot: cereal lives under the openpilot package
        import openpilot.cereal.messaging as messaging
    # The radar's raw tracks were renamed from liveTracks to radarTracks in newer openpilot;
    # use whichever this device has, and carry on without them if it has neither.
    global RADAR_SVC
    base = ["radarState", "modelV2", "carState", "carControl"]
    sm = None
    for name in ("radarTracks", "liveTracks", None):
        try:
            sm = messaging.SubMaster(base + ([name] if name else []))
        except KeyError:
            continue
        RADAR_SVC = name
        break
    print(f"radar tracks from: {RADAR_SVC or 'none on this device'}", flush=True)
    warned = False
    last_log = 0.0
    while True:
        sm.update(int(1000 / RATE_HZ))
        try:
            msg = read_frame(sm)
        except Exception as e:  # keep streaming whatever else works; note the problem once
            if not warned:
                print(f"skipped a frame: {e!r}", flush=True)
                warned = True
            continue
        with lock:
            latest["msg"] = msg
        now = time.time()
        if now - last_log >= LOG_EVERY:
            last_log = now
            try:
                log_summary(sm, msg)
            except Exception as e:
                print(f"summary failed: {e!r}", flush=True)


def log_summary(sm, msg):
    """One line every LOG_EVERY s: what openpilot reports, to see why something isn't shown."""
    rs, mv = sm["radarState"], sm["modelV2"]
    l1 = rs.leadOne
    ml = list(getattr(mv, "leadsV3", []) or [])
    m0 = f"{float(ml[0].prob):.2f}@{float(ml[0].x[0]) if len(ml[0].x) else -1:.1f}m" if ml else "none"
    sent = (msg.get("radarState") or {}).get("leadOne", {})
    print(
        time.strftime("%H:%M:%S"),
        f"v={float(sm['carState'].vEgo):.1f}",
        f"radar: alive={sm.alive['radarState']} valid={sm.valid['radarState']} "
        f"lead1 present={lead_present(l1)} d={float(l1.dRel):.1f} prob={float(l1.modelProb):.2f}",
        f"| model lead {m0}",
        f"| sent lead {'yes ' + sent.get('source', 'radar') if sent.get('status') else 'no'}",
        f"| steering {bool(sm['carControl'].latActive)} speed {bool(sm['carControl'].longActive)}",
        f"| radar points {len(radar_points(sm[RADAR_SVC])) if RADAR_SVC and seen(sm, RADAR_SVC) else 'none'} "
        f"side cars {len(msg.get('radarTracks', []))}",
        f"| lane probs {[round(float(p), 2) for p in mv.laneLineProbs]}",
        f"edge stds {[round(float(x), 2) for x in mv.roadEdgeStds]}",
        flush=True,
    )


def seen(sm, name):
    """Has this message arrived at least once (works across openpilot versions)?"""
    rf = getattr(sm, "recv_frame", None)
    if rf is not None:
        return rf[name] > 0
    return sm.updated[name] or sm.valid[name]


def read_frame(sm):
    msg = {}
    # Always send openpilot's latest view, even on a cycle where nothing new arrived.
    if seen(sm, "radarState"):
        rs = sm["radarState"]
        msg["radarState"] = {"leadOne": lead_dict(rs.leadOne), "leadTwo": lead_dict(rs.leadTwo)}
    # If the radar has no lead but the camera model clearly sees one, use the model's.
    if seen(sm, "modelV2") and not msg.get("radarState", {}).get("leadOne", {}).get("status"):
        ml = model_lead(sm["modelV2"])
        if ml:
            msg.setdefault("radarState", {"leadTwo": {"status": False}})["leadOne"] = ml
    if seen(sm, "modelV2"):
        mv = sm["modelV2"]
        msg["modelV2"] = {
            "laneLines": [curve(ln) for ln in mv.laneLines],
            "laneLineProbs": [float(p) for p in mv.laneLineProbs],
            "roadEdges": [curve(e) for e in mv.roadEdges],
            "roadEdgeStds": [float(s) for s in mv.roadEdgeStds],
            "position": curve(mv.position),
        }
    if RADAR_SVC and seen(sm, RADAR_SVC):
        rs = msg.get("radarState", {})
        leads = [rs.get("leadOne", {}), rs.get("leadTwo", {})]
        path = msg.get("modelV2", {}).get("position", {})
        msg["radarTracks"] = side_cars(radar_points(sm[RADAR_SVC]), float(sm["carState"].vEgo), leads, path, time.time())
    if seen(sm, "carControl"):
        cc = sm["carControl"]
        msg["carControl"] = {"latActive": bool(cc.latActive), "longActive": bool(cc.longActive)}
    msg["carState"] = {"vEgo": float(sm["carState"].vEgo)}
    return msg


def demo_model(t):
    """Lane lines on a gentle S-bend, 3.6 m lanes, like modelV2 would report them."""
    xs = [192.0 * (i / 32) ** 2 for i in range(33) if 192.0 * (i / 32) ** 2 <= LINE_RANGE]
    bend = 0.0009 * math.sin(t / 6)                          # curvature, 1/m
    line = lambda off: {"x": [round(x, 2) for x in xs], "y": [round(off + bend * x * x / 2, 3) for x in xs]}
    return {
        "laneLines": [line(-5.4), line(-1.8), line(1.8), line(5.4)],
        "laneLineProbs": [0.35, 0.95, 0.9, 0.5],
        "roadEdges": [line(-7.4), line(7.0)],
        "roadEdgeStds": [0.4, 0.6],
        "position": line(0.0),
    }


def demo_loop():
    t0 = time.time()
    while True:
        t = time.time() - t0
        v = 9.0 + 9.0 * math.sin(t / 7)                      # 0 to 40 mph, to show the path colours
        d = 22 + 12 * math.sin(t / 4)
        phase = t % 30                                       # off, then steering, then steering + speed
        msg = {
            "radarState": {
                "leadOne": {"dRel": d, "yRel": 0.2 * math.sin(t / 3), "vRel": 3 * math.cos(t / 4),
                            "vLead": v + 3 * math.cos(t / 4), "status": True, "modelProb": 0.95},
                "leadTwo": {"dRel": d + 30, "yRel": 0.0, "vRel": 0.0, "vLead": v, "status": t % 20 < 12, "modelProb": 0.7},
            },
            "modelV2": demo_model(t),
            "carControl": {"latActive": phase >= 8, "longActive": phase >= 16},
            "radarTracks": [                                 # cars in the lanes beside us
                {"id": 1, "dRel": 9 + 7 * math.sin(t / 5), "yRel": 3.6, "vRel": 0.6 * math.cos(t / 5)},
                {"id": 2, "dRel": 26 + 4 * math.sin(t / 9), "yRel": -3.5, "vRel": 0.0},
            ] + ([{"id": 3, "dRel": 44.0, "yRel": 3.7, "vRel": -0.5}] if t % 14 < 9 else []),
            "carState": {"vEgo": v},
        }
        with lock:
            latest["msg"] = msg
        time.sleep(1 / RATE_HZ)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] != "/stream":
            self.send_error(404)
            return
        # Send each small update at once instead of waiting to batch it with the next one
        # (phones on power-saving Wi-Fi acknowledge slowly, which made updates bunch up).
        self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            while True:
                with lock:
                    msg = latest["msg"]
                if msg is not None:
                    self.wfile.write(b"data: " + json.dumps(msg).encode() + b"\n\n")
                    self.wfile.flush()
                time.sleep(1 / RATE_HZ)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, *args):
        pass


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--port", type=int, default=8089)
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--demo", action="store_true", help="send a made-up lead car (no comma needed)")
    args = ap.parse_args()
    threading.Thread(target=demo_loop if args.demo else openpilot_loop, daemon=True).start()
    print(f"Streaming on http://{args.host}:{args.port}/stream" + (" (demo)" if args.demo else ""), flush=True)
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
