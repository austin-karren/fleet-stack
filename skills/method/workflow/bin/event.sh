#!/usr/bin/env bash
# event.sh <parent-agent> <child-agent> <event-file>
# One call per event. Writes the inbox record, appends the child's log, then prompts the parent;
# when hc send fails (unknown target, blocked), a detached retry sends every 60 s for 15 min.
set -u
[ $# -eq 3 ] || { echo "event.sh: usage: event.sh <parent> <child> <event-file> (the event is a file, never inline text)" >&2; exit 2; }
parent=$1; child=$2; file=$3
[ -r "$file" ] || { echo "event.sh: no readable event file at '$file' (the third argument is a path, not the verb)" >&2; exit 2; }
: "${FLEET_DIR:?FLEET_DIR is not set}"
case "$parent" in
  orchestrator|"$(cat "$FLEET_DIR/orchestrator/NAME" 2>/dev/null)") pdir="$FLEET_DIR/orchestrator" ;;
  *) pdir="$FLEET_DIR/dispatchers/$parent" ;;
esac
# A dispatcher logs in its own folder; a worker logs under its dispatcher's workers/<name>.
cdir="$FLEET_DIR/dispatchers/$child"; [ -d "$cdir" ] || cdir="$pdir/workers/$child"
# Line 1 is the event verb; read it once (the language guard and the compact check both use it).
first=$(grep -m1 -v '^[[:space:]]*$' "$file")
# Language guard: line 1 must start with a verb defined in workflow/EVENTS.md (one source).
lang="${EVENTS_MD:-$HOME/.agents/skills/workflow/EVENTS.md}"
if [ -r "$lang" ]; then
  verbs=$(grep -oE '^\*\*[A-Z][A-Z-]*( [A-Z]+)?\*\*:' "$lang" | sed -E 's/^\*\*(.*)\*\*:$/\1/')
  ok=
  while IFS= read -r v; do case "$first" in "$v"|"$v "*|"$v:"*) ok=1; break;; esac; done <<< "$verbs"
  if [ -z "$ok" ]; then
    echo "event.sh: refused. Line 1 must start with a verb defined in $lang (got: ${first%% *}). Not sent." >&2
    exit 2
  fi
fi
mkdir -p "$pdir/inbox/done" "$cdir"
# Nanosecond stamp keeps names unique and time-sortable; noclobber plus a counter covers a tie.
ts=$(date -u +%Y%m%dT%H%M%S.%NZ)
inbox="$pdir/inbox/$ts-$child.md"; n=1
until (set -C; cat "$file" > "$inbox") 2>/dev/null; do
  [ -e "$inbox" ] || { echo "event.sh: cannot write $inbox. Not sent." >&2; exit 1; }
  n=$((n + 1)); inbox="$pdir/inbox/${ts%Z}_${n}Z-$child.md"
done
{ echo "## $ts -> $parent ($(basename "$inbox"))"; cat "$file"; echo; } >> "$cdir/log.md"
text="EVENT $(basename "$inbox")
$(cat "$file")"
# Wake the parent through hc (herdr-app). The orchestrator's hc address is in orchestrator/HC_ADDR;
# a dispatcher's hc terminal name is its agent name.
target=$parent
[ "$pdir" = "$FLEET_DIR/orchestrator" ] && target=$(cat "$FLEET_DIR/orchestrator/HC_ADDR" 2>/dev/null || echo "$parent")

if hc send "$target" "$text" >/dev/null 2>&1; then exit 0; fi
nohup bash -c 'for i in $(seq 1 15); do sleep 60; hc send "$1" "$2" >/dev/null 2>&1 && exit 0; done' _ "$target" "$text" >/dev/null 2>&1 &
exit 0
