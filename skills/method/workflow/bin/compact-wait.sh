#!/usr/bin/env bash
# compact-wait.sh <lane> <state-file> — detached idle-waiter for the compact-once boundary.
# event.sh launches this in the background and returns at once; it never runs inline, because a
# `/compact` sent to a BUSY pi lane ABORTS its running tool call (it does not wait for idle), and
# event.sh runs inside the sender's own tool call — a synchronous self-send would kill event.sh
# mid-run and the lane would lose its STATE.md rewrite and its next step.
#
# So: poll until the lane is no longer `working`, send one `/compact`, and set `compacted: true`
# in its STATE.md ONLY after a new CompactionEntry actually lands in its session file. A compact
# can fail ("Nothing to compact"), and the flag must never be written on a failed compact.
set -euo pipefail
lane=${1:?usage: compact-wait.sh <lane> <state-file>}
state=${2:?usage: compact-wait.sh <lane> <state-file>}
here=$(dirname "$0")
send="$here/pi-send.sh"
[ -x "$send" ] || exit 0
command -v hc >/dev/null || exit 0
command -v jq >/dev/null || exit 0

# Resolve the lane's newest session file (the CONTEXT-METER slug), so we can see its compactions.
session_file() {
  local json cwd slug dir
  json=$(hc get "$lane" --json 2>/dev/null) || return 1
  cwd=$(jq -r '.cwd // empty' <<<"$json")
  [ -n "$cwd" ] || return 1
  slug="-${cwd//\//-}--"
  dir="$HOME/.pi/agent/sessions/$slug"
  [ -d "$dir" ] || return 1
  ls -t "$dir"/*.jsonl 2>/dev/null | head -1
}

compaction_count() {
  local f=$1
  [ -f "$f" ] || { echo 0; return; }
  jq -rs 'map(select(.type=="compaction")) | length' "$f" 2>/dev/null || echo 0
}

# Wait until the lane is idle (not `working`). Cap the wait so a stuck lane does not pin a waiter.
end=$((SECONDS + 1800))   # 30 minutes
while [ "$SECONDS" -lt "$end" ]; do
  st=$(hc get "$lane" --json 2>/dev/null | jq -r '.status.state // empty')
  [ "$st" != working ] && break
  sleep 5
done

file=$(session_file || true)
before=0
[ -n "$file" ] && before=$(compaction_count "$file")

# Send one /compact. pi-send.sh strips the hc terminal vars so pi's parser sees the slash.
"$send" "$lane" /compact >/dev/null 2>&1 || exit 0

# Confirm a NEW CompactionEntry landed before flipping the flag. A failed compact adds none.
cend=$((SECONDS + 120))
while [ "$SECONDS" -lt "$cend" ]; do
  file=$(session_file || true)
  if [ -n "$file" ]; then
    after=$(compaction_count "$file")
    if [ "$after" -gt "$before" ]; then
      # Flip compacted: false -> true in place, preserving the rest of the line's text.
      if [ -w "$state" ]; then
        tmp=$(mktemp "$(dirname "$state")/.STATE.XXXXXX" 2>/dev/null) || exit 0
        if sed -E 's/^([[:space:]]*compacted:[[:space:]]*)false([[:space:]]*)$/\1true\2/I' "$state" > "$tmp"; then
          mv "$tmp" "$state"
        else
          rm -f "$tmp"
        fi
      fi
      exit 0
    fi
  fi
  sleep 3
done
# No new CompactionEntry within the window: the compact failed. Leave compacted: false so the
# next boundary retries. (At 150k this does not happen; it is the "Nothing to compact" guard.)
exit 0
