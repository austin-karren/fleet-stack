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

# Compact once at a boundary. After a boundary verb is sent successfully, if the sender's
# (the child's) lane has not compacted yet and its context is over the line, launch a DETACHED
# idle-waiter that sends one /compact. It must be detached, never inline: a /compact sent to a
# busy pi lane aborts its running tool call, and event.sh runs inside the sender's own tool call,
# so a synchronous self-send would kill event.sh mid-run. The waiter (compact-wait.sh) does the
# polling, the send, and records the compaction; event.sh returns at once, never blocking, never
# changing its exit code.
#
# "Has not compacted yet" is the ABSENCE of the <lane>/COMPACTED marker, a file the lane never
# rewrites (an in-STATE.md flag resets to false on the lane's next rewrite and earns a second
# compaction). The marker is the sole record; STATE.md carries no compaction flag.
# Two boundary events a second apart would otherwise start two waiters and send two /compact, so
# a per-lane mkdir lock (atomic) admits only the first; compact-wait.sh removes it on exit.
maybe_compact() {
  case "$first" in
    PR-READY|PR-READY\ *|PR-READY:*|MERGED|MERGED\ *|MERGED:*|NOTE|NOTE\ *|NOTE:*|WALK|WALK\ *|WALK:*|DONE|DONE\ *|DONE:*) ;;
    *) return 0 ;;   # Non-boundary verb (e.g. BLOCKED): nothing to do.
  esac
  local dir bin waiter ctx line
  [ -d "$cdir" ] || return 0
  # Already compacted: the COMPACTED marker file exists. The marker is the sole source of truth;
  # there is no STATE.md flag to consult (the lane rewrites STATE.md, so a flag there is unsafe).
  [ -e "$cdir/COMPACTED" ] && return 0
  dir=$(dirname "$0"); bin="$dir/context-of.sh"; waiter="$dir/compact-wait.sh"
  [ -x "$bin" ] && [ -x "$waiter" ] || return 0
  ctx=$("$bin" "$child" 2>/dev/null) || return 0   # unknown context: do nothing
  # The line: compact_at: cached in orchestrator/STATE.md; default 150000 if absent.
  line=$(grep -m1 -iE '^[[:space:]]*compact_at:[[:space:]]*[0-9]+' "$FLEET_DIR/orchestrator/STATE.md" 2>/dev/null | grep -oE '[0-9]+' | head -1)
  [ -n "$line" ] || line=150000
  [ "$ctx" -gt "$line" ] 2>/dev/null || return 0
  # Reclaim a stale lock: a waiter killed without its EXIT trap (SIGKILL, reboot) leaves the
  # directory behind, and every later boundary would then find it and send nothing forever. A
  # LIVE waiter can run far past any fixed age (its decisions wait alone is up to 30 min), so age
  # is the wrong test; instead the waiter touches the lock on every poll (see compact-wait.sh's
  # LOCK LIVENESS CONTRACT) and we reclaim only a lock NOT touched for COMPACT_LOCK_STALE_MIN
  # minutes, i.e. a dead waiter. Keep this value in step with the waiter's poll cadence.
  local stale=${COMPACT_LOCK_STALE_MIN:-5}
  find "$cdir/.compact-lock" -maxdepth 0 -mmin +"$stale" -exec rmdir {} \; 2>/dev/null
  # One waiter per lane: mkdir is atomic, so a concurrent second boundary loses the race here.
  mkdir "$cdir/.compact-lock" 2>/dev/null || return 0
  # Detach the waiter: it outlives event.sh and sends /compact only once the lane is idle.
  setsid "$waiter" "$child" "$cdir" >/dev/null 2>&1 < /dev/null &
  return 0
}

if hc send "$target" "$text" >/dev/null 2>&1; then maybe_compact; exit 0; fi
nohup bash -c 'for i in $(seq 1 15); do sleep 60; hc send "$1" "$2" >/dev/null 2>&1 && exit 0; done' _ "$target" "$text" >/dev/null 2>&1 &
exit 0
