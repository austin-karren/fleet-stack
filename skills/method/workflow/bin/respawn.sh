#!/usr/bin/env bash
# respawn.sh <lane> [--dry-run] — succeed a lane from its hc record alone (SPAWN.md §
# Succession steps 2 to 4), for any lane kind. Reads the old terminal's argv, labels, cwd and
# name with `hc get`, kills and removes it, starts a fresh pi (no --session) with the same name,
# labels, cwd and argv, waits with pi-ready.sh, renames space and tab from the lane's LABEL when
# it is a dispatcher, and prompts the successor to read its folder and continue.
#
# Refuses (exit 1, one reason) when fleet-self.sh rejects the terminal, when HANDOFF.md is older
# than STATE.md (the lane never wrote its handoff), or when the lane is the orchestrator (a
# person names an orchestrator successor; fleet § 9b).
#
# --dry-run prints the commands it would run and changes nothing.
set -euo pipefail

lane=""
dry=
for a in "$@"; do
  case "$a" in
    --dry-run) dry=1 ;;
    -*) echo "respawn: unknown option $a" >&2; exit 2 ;;
    *) [ -z "$lane" ] && lane=$a || { echo "respawn: one lane only" >&2; exit 2; } ;;
  esac
done
[ -n "$lane" ] || { echo "respawn: usage: respawn.sh <lane> [--dry-run]" >&2; exit 2; }

here=$(dirname "$0")
self="$here/fleet-self.sh"
ready="$here/pi-ready.sh"
[ -x "$self" ] || { echo "respawn: missing $self" >&2; exit 1; }

# Fleet identity from the terminal; this also refuses a terminal that is not a fleet lane.
FLEET_DIR=
got=
while IFS= read -r line; do
  case "$line" in
    FLEET_DIR=*) FLEET_DIR=${line#FLEET_DIR=} ;;
    LANE=*) got=${line#LANE=} ;;
  esac
done < <("$self" "$lane")
[ -n "$FLEET_DIR" ] && [ "$got" = "$lane" ] || { echo "respawn: fleet-self rejected $lane" >&2; exit 1; }

# The orchestrator is succeeded by a person (fleet § 9b), never here.
orch_name=$(cat "$FLEET_DIR/orchestrator/NAME" 2>/dev/null || true)
if [ "$lane" = "$orch_name" ] || [ "$lane" = "orchestrator" ]; then
  echo "respawn: $lane is the orchestrator; a person names its successor (fleet § 9b)" >&2
  exit 1
fi

# The lane folder: a dispatcher or a worker.
dir="$FLEET_DIR/dispatchers/$lane"
kind=dispatcher
if [ ! -d "$dir" ]; then
  dir=$(ls -d "$FLEET_DIR"/dispatchers/*/workers/"$lane" 2>/dev/null | head -1 || true)
  kind=worker
fi
[ -n "$dir" ] && [ -d "$dir" ] || { echo "respawn: no lane folder for $lane under $FLEET_DIR" >&2; exit 1; }

# HANDOFF.md must be newer than STATE.md: the lane must have written its handoff before succession.
[ -f "$dir/HANDOFF.md" ] || { echo "respawn: no HANDOFF.md in $dir (the lane must hand off first)" >&2; exit 1; }
if [ "$dir/STATE.md" -nt "$dir/HANDOFF.md" ]; then
  echo "respawn: HANDOFF.md is older than STATE.md in $dir (stale handoff)" >&2
  exit 1
fi

# The old terminal's record: argv, labels, cwd. Rebuild the same shape, a fresh pi (no --session).
json=$(hc get "$lane" --json 2>/dev/null) || { echo "respawn: hc get $lane failed" >&2; exit 1; }
cwd=$(jq -r '.cwd // empty' <<<"$json")
[ -n "$cwd" ] || { echo "respawn: no cwd for $lane" >&2; exit 1; }
mapfile -t argv < <(jq -r '.argv[]?' <<<"$json")
[ "${#argv[@]}" -gt 0 ] || { echo "respawn: no argv for $lane" >&2; exit 1; }
# Labels: rebuild the --label flags from the record's label map.
mapfile -t labelflags < <(jq -r '.labels | to_entries[]? | "\(.key)=\(.value)"' <<<"$json")

label_args=()
for l in "${labelflags[@]}"; do label_args+=(--label "$l"); done

# The resume prompt points the successor at its folder.
prompt="Read \`$dir/\` (STATE.md, HANDOFF.md) and continue."

# The display name for a dispatcher rename comes from its LABEL file.
disp_label=""
[ "$kind" = dispatcher ] && disp_label=$(cat "$FLEET_DIR/dispatchers/$lane/LABEL" 2>/dev/null || true)

run_cmd=(hc run --bg --keep --name "$lane" --no-parent --outlive-parent --cwd "$cwd")
run_cmd+=("${label_args[@]}" -- "${argv[@]}")

if [ -n "$dry" ]; then
  echo "# respawn --dry-run for $lane ($kind)"
  echo "hc kill $lane"
  echo "hc rm $lane"
  printf '%q ' "${run_cmd[@]}"; echo
  echo "$ready $lane 60"
  if [ "$kind" = dispatcher ] && [ -n "$disp_label" ]; then
    echo "herdr-app do space.rename --id sp-$lane --name $disp_label"
    echo "herdr-app do tab.rename --id tb-$lane --name $disp_label"
  fi
  echo "hc send $lane <resume prompt>: $prompt"
  exit 0
fi

# Step 2: retire the old terminal.
hc kill "$lane" >/dev/null 2>&1 || true
hc rm "$lane" >/dev/null 2>&1 || true

# Step 3: start the successor.
"${run_cmd[@]}"
"$ready" "$lane" 60

# Rename space and tab for a dispatcher (SPAWN.md § Sidebar layout).
if [ "$kind" = dispatcher ] && [ -n "$disp_label" ]; then
  herdr-app "do" space.rename --id "sp-$lane" --name "$disp_label" >/dev/null 2>&1 || true
  herdr-app "do" tab.rename --id "tb-$lane" --name "$disp_label" >/dev/null 2>&1 || true
fi

# Step 4: prompt the successor.
hc send "$lane" "$prompt"
echo "respawn: succeeded $lane ($kind) from its hc record"
