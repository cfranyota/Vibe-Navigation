#!/usr/bin/env bash
# Vibe Navigation: install the openpilot bridge on a comma device (comma 3X / comma four).
#
# Run on the comma over SSH:
#   curl -fsSL https://raw.githubusercontent.com/cfranyota/Vibe-Navigation/main/tools/install_bridge.sh | bash
# Remove it again:
#   curl -fsSL https://raw.githubusercontent.com/cfranyota/Vibe-Navigation/main/tools/install_bridge.sh | bash -s -- --remove
#
# What it does:
#   1. Downloads openpilot_bridge.py to /data (the comma's storage that survives updates).
#   2. Starts it now. It only reads what openpilot publishes; it never changes how openpilot drives.
#   3. Makes it start by itself whenever the comma boots, by adding one line to /data/continue.sh
#      (the script that launches openpilot). The line runs in the background 20 s after boot,
#      so even if the bridge fails, openpilot starts exactly as before. A backup of the original
#      is kept at /data/continue.sh.vibe-backup, and the edit is checked before it is saved.
#   4. Prints the address to type into the app.
set -euo pipefail

# Everything is inside main(), so nothing runs until the whole script has downloaded.
main() {
ROOT="${VIBE_ROOT:-/data}"            # VIBE_* are only for testing off the device
SRC="${VIBE_SRC:-https://raw.githubusercontent.com/cfranyota/Vibe-Navigation/main/tools/openpilot_bridge.py}"
ARGS="${VIBE_BRIDGE_ARGS:-}"
BRIDGE="$ROOT/openpilot_bridge.py"
START="$ROOT/vibe_bridge_start.sh"
LOG="$ROOT/vibe_bridge.log"
CONT="$ROOT/continue.sh"
MARK="# vibe-navigation bridge"

say() { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m%s\033[0m\n' "$*"; exit 1; }

stop_bridge() { pkill -f "$BRIDGE" 2>/dev/null || true; }

remove_autostart() {
  if [ -f "$CONT" ] && grep -qF "$MARK" "$CONT"; then
    grep -vF "$MARK" "$CONT" > "$CONT.vibe-tmp" && cat "$CONT.vibe-tmp" > "$CONT" && rm -f "$CONT.vibe-tmp"
  fi
}

if [ "${1:-}" = "--remove" ]; then
  stop_bridge
  remove_autostart
  rm -f "$BRIDGE" "$START" "$LOG"
  say "Removed. openpilot starts as it did before."
  exit 0
fi

[ -d "$ROOT/openpilot" ] || fail "No $ROOT/openpilot here. Run this on the comma device (over SSH)."

say "1/4  Downloading the bridge"
curl -fsSL "$SRC" -o "$BRIDGE.new" || fail "Download failed. Is the comma on Wi-Fi with internet?"
PY=python3
[ -x /usr/local/venv/bin/python3 ] && PY=/usr/local/venv/bin/python3
"$PY" -c "import ast,sys; ast.parse(open(sys.argv[1]).read())" "$BRIDGE.new" || fail "The download looks broken; nothing was changed."
mv "$BRIDGE.new" "$BRIDGE"

cat > "$START" <<START_EOF
#!/usr/bin/env bash
# Starts the Vibe Navigation bridge (installed by install_bridge.sh).
pkill -f "$BRIDGE" 2>/dev/null || true
cd "$ROOT/openpilot"
PYTHONPATH="$ROOT/openpilot" nohup "$PY" "$BRIDGE" $ARGS < /dev/null > "$LOG" 2>&1 &
START_EOF
chmod +x "$START"

say "2/4  Starting it"
"$START"
sleep 4
if ! pgrep -f "$BRIDGE" > /dev/null; then
  echo "--- $LOG ---"; tail -20 "$LOG" 2>/dev/null || true
  fail "The bridge stopped right away (reason above). Send this to whoever helps you."
fi
out="$(curl -s --max-time 2 "http://127.0.0.1:8089/stream" 2>/dev/null || true)"
if printf '%s' "$out" | grep -q '^data:'; then
  echo "Streaming."
else
  echo "Running (no data yet; that's normal while openpilot is starting)."
fi

say "3/4  Starting it with the comma"
if [ ! -f "$CONT" ]; then
  echo "No $CONT on this device, so it won't start by itself. Run $START after each boot."
elif grep -qF "$MARK" "$CONT"; then
  echo "Already set up."
elif ! grep -q '^[[:space:]]*exec ' "$CONT"; then
  echo "$CONT looks unusual, so I left it alone. Run $START after each boot."
else
  [ -f "$CONT.vibe-backup" ] || cp "$CONT" "$CONT.vibe-backup"
  awk -v line="(sleep 20; $START) > /dev/null 2>&1 &  $MARK" \
    'done == 0 && /^[[:space:]]*exec / { print line; done = 1 } { print }' "$CONT" > "$CONT.vibe-tmp"
  if bash -n "$CONT.vibe-tmp" && grep -qF "$MARK" "$CONT.vibe-tmp"; then
    cat "$CONT.vibe-tmp" > "$CONT"      # keeps the file's owner and permissions
    echo "Done: it will start by itself every time the comma boots."
  else
    echo "Couldn't add it safely, so $CONT is unchanged. Run $START after each boot."
  fi
  rm -f "$CONT.vibe-tmp"
fi

say "4/4  In Vibe Navigation: Settings → comma / openpilot → Connect, and type:"
IPS="$(hostname -I 2>/dev/null || true)"
for ip in $IPS; do
  case "$ip" in 127.*|*:*) ;; *) printf '      \033[1m%s\033[0m\n' "$ip" ;; esac
done
echo "  (use the one on the same Wi-Fi as the phone or tablet; 192.168.43.1 if it joined the comma's hotspot)"
}

main "$@"
