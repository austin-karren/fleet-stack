#!/usr/bin/env bash
# pi-ready.sh <terminal> [cap-seconds]
# Waits until a freshly started pi reports idle to hc, so the first prompt is not lost.
# hc wait is not a readiness check for pi: it can return early (reason message, status null)
# or time out, and a prompt sent before pi is idle disappears.
set -u
PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:$PATH"
t=$1; cap=${2:-60}; end=$((SECONDS + cap))
while [ "$SECONDS" -lt "$end" ]; do
  [ "$(hc get "$t" --json 2>/dev/null | jq -r '.status.state // empty')" = idle ] && exit 0
  sleep 1
done
echo "pi-ready: $t not idle after ${cap}s" >&2; exit 1
