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
     "modelV2": {"laneLines": [{"y": [...]}, ...], "laneLineProbs": [...]},
     "carState": {"vEgo": ...}}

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

latest = {"msg": None}
lock = threading.Lock()


def lead_dict(ld):
    return {
        "dRel": float(ld.dRel), "yRel": float(ld.yRel), "vRel": float(ld.vRel),
        "vLead": float(ld.vLead), "status": bool(ld.status), "modelProb": float(ld.modelProb),
    }


OPENPILOT_DIR = "/data/openpilot"


def openpilot_loop():
    # openpilot's own message library lives in its folder, not next to this script.
    if os.path.isdir(OPENPILOT_DIR) and OPENPILOT_DIR not in sys.path:
        sys.path.insert(0, OPENPILOT_DIR)
    try:  # only on the comma device
        import cereal.messaging as messaging
    except ImportError:  # newer openpilot and sunnypilot: cereal lives under the openpilot package
        import openpilot.cereal.messaging as messaging
    sm = messaging.SubMaster(["radarState", "modelV2", "carState"])
    while True:
        sm.update(int(1000 / RATE_HZ))
        msg = {}
        if sm.valid["radarState"] or sm.updated["radarState"]:
            rs = sm["radarState"]
            msg["radarState"] = {"leadOne": lead_dict(rs.leadOne), "leadTwo": lead_dict(rs.leadTwo)}
        if sm.updated["modelV2"] or sm.valid["modelV2"]:
            mv = sm["modelV2"]
            msg["modelV2"] = {
                "laneLines": [{"y": [float(v) for v in list(ln.y)[:3]]} for ln in mv.laneLines],
                "laneLineProbs": [float(p) for p in mv.laneLineProbs],
            }
        msg["carState"] = {"vEgo": float(sm["carState"].vEgo)}
        with lock:
            latest["msg"] = msg


def demo_loop():
    t0 = time.time()
    while True:
        t = time.time() - t0
        v = 13.0
        d = 22 + 12 * math.sin(t / 4)
        msg = {
            "radarState": {
                "leadOne": {"dRel": d, "yRel": 0.2 * math.sin(t / 3), "vRel": 3 * math.cos(t / 4),
                            "vLead": v + 3 * math.cos(t / 4), "status": True, "modelProb": 0.95},
                "leadTwo": {"dRel": d + 30, "yRel": 0.0, "vRel": 0.0, "vLead": v, "status": t % 20 < 12, "modelProb": 0.7},
            },
            "modelV2": {"laneLines": [{"y": [-5.4]}, {"y": [-1.8]}, {"y": [1.8]}, {"y": [5.4]}],
                        "laneLineProbs": [0.3, 0.9, 0.9, 0.3]},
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
