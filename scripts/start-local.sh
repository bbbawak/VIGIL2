#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
[[ -f .env.pilot ]] || { echo "Run python3 scripts/setup-local.py /path/to/eagle first."; exit 1; }
source .env.pilot
command -v ffmpeg >/dev/null; command -v ffprobe >/dev/null
# Rebuild when there is no build or the app changed after it, so an old version is never served.
if [[ ! -f .next/BUILD_ID ]] || [[ -n "$(find src sport-vigil package.json package-lock.json next.config.ts -type f -newer .next/BUILD_ID -print -quit)" ]]; then npm run build; fi
export PORT="${PORT:-3000}"
node -e 'const s=require("node:net").createServer();s.on("error",e=>{console.error("Local listener unavailable:",e.code);process.exitCode=1});s.listen(Number(process.env.PORT),"127.0.0.1",()=>s.close())' || exit 1
RUNTIME_LOCK="$PWD/data/private-pilot-launch.lock"
unlock(){ rm -f "$RUNTIME_LOCK/pid"; rmdir "$RUNTIME_LOCK" 2>/dev/null || true; }
if ! mkdir "$RUNTIME_LOCK" 2>/dev/null; then
  sleep 1 # let a copy that is starting right now write its pid
  owner="$(cat "$RUNTIME_LOCK/pid" 2>/dev/null || true)"
  if [[ -n "$owner" ]] && ps -p "$owner" -o command= 2>/dev/null | grep -Eq 'start-local|purge-private-pilot'; then echo "VIGIL2 is already running."; exit 1; fi
  echo "Clearing the lock left by a copy that did not shut down cleanly."
  unlock
  mkdir "$RUNTIME_LOCK" 2>/dev/null || { echo "Private runtime already active or lock needs manual review."; exit 1; }
fi
echo $$ > "$RUNTIME_LOCK/pid"
trap unlock EXIT
node --import tsx sport-vigil/analysis-worker.ts &
worker_pid=$!
node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port "$PORT" &
web_pid=$!
cleanup(){ kill "$web_pid" "$worker_pid" 2>/dev/null || true; wait "$web_pid" "$worker_pid" 2>/dev/null || true; unlock; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
printf 'Private pilot: http://127.0.0.1:%s/login\n' "$PORT"
while kill -0 "$web_pid" 2>/dev/null && kill -0 "$worker_pid" 2>/dev/null; do sleep 1; done
echo "A service exited; stopping the other service."
exit 1
