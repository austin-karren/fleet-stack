#!/usr/bin/env bash
# beat.sh <terminal> <beat prompt>
# Run by a lane's systemd timer. pi steers a message typed mid-turn into the running turn,
# so a beat is sent only when the lane is idle or done; a busy lane skips this beat and gets
# the next one. hc send --if idle cannot do this: pi sits at "done" after every turn.
set -u
PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:$PATH"
state=$(hc get "$1" --json 2>/dev/null | jq -r '.status.state // empty')
case "$state" in
  idle|done) exec hc send "$1" "$2" ;;
  "") echo "beat.sh: $1 is not a live terminal; stop its timer" >&2; exit 1 ;;
  *) echo "beat.sh: $1 is $state; skipped" ;;
esac
