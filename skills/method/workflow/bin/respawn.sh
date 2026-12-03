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

# Detached worker mode (internal): steps 2 to 4 re-exec this script with a params file, in a
# fresh session (setsid) so the old terminal's death does not abort them. See the dispatch below.
if [ "${1:-}" = "--run-detached" ]; then
  params=${2:?respawn: --run-detached needs a params file}
  # shellcheck source=/dev/null
  . "$params"
  rm -f "$params"
  sleep 2   # let the caller's tool call settle so the successor does not race the dying terminal
  hc kill "$lane" >/dev/null 2>&1 || true
  hc rm "$lane" >/dev/null 2>&1 || true
  # The successor is a fresh session; clear the compaction marker so it can compact once itself.
  [ -n "${dir:-}" ] && rm -f "$dir/COMPACTED"
  "${run_cmd[@]}"
  "$ready" "$lane" 60
  if [ "$kind" = dispatcher ] && [ -n "$disp_label" ]; then
    herdr-app "do" space.rename --id "sp-$lane" --name "$disp_label" >/dev/null 2>&1 || true
    herdr-app "do" tab.rename --id "tb-$lane" --name "$disp_label" >/dev/null 2>&1 || true
  fi
  hc send "$lane" "$prompt"
  echo "respawn: succeeded $lane ($kind) from its hc record"
  exit 0
fi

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
script=$(cd "$here" && pwd)/$(basename "$0")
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

# Refusals. Outside dry-run each exits 1 with one reason; in dry-run they become "would-refuse"
# lines so the spawn block still previews. The folder and hc-record refusals below are hard even
# in dry-run: without them there is no block to print.
would_refuse=()
refuse() {  # refuse <reason>
  if [ -n "$dry" ]; then would_refuse+=("$1"); else echo "respawn: $1" >&2; exit 1; fi
}

# The orchestrator is succeeded by a person (fleet § 9b), never here.
orch_name=$(cat "$FLEET_DIR/orchestrator/NAME" 2>/dev/null || true)
if [ "$lane" = "$orch_name" ] || [ "$lane" = "orchestrator" ]; then
  refuse "$lane is the orchestrator; a person names its successor (fleet § 9b)"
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
if [ ! -f "$dir/HANDOFF.md" ]; then
  refuse "no HANDOFF.md in $dir (the lane must hand off first)"
elif [ "$dir/STATE.md" -nt "$dir/HANDOFF.md" ]; then
  refuse "HANDOFF.md is older than STATE.md in $dir (stale handoff)"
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
  for r in ${would_refuse[@]+"${would_refuse[@]}"}; do echo "would-refuse: $r"; done
  echo "hc kill $lane"
  echo "hc rm $lane"
  printf '%q ' "${run_cmd[@]}"; echo
  echo "$ready $lane 60"
  # Rename only a dispatcher that has a LABEL (a utility in dispatchers/<name> has none).
  if [ "$kind" = dispatcher ] && [ -n "$disp_label" ]; then
    printf 'herdr-app do space.rename --id sp-%s --name %q\n' "$lane" "$disp_label"
    printf 'herdr-app do tab.rename --id tb-%s --name %q\n' "$lane" "$disp_label"
  fi
  echo "hc send $lane <resume prompt>: $prompt"
  exit 0
fi

# Steps 2 to 4 run DETACHED. A lane runs respawn.sh on itself, so `hc kill <self>` would abort
# the tool call running this script before `hc run` could start the successor (the same class of
# bug that made event.sh detach its /compact). Serialise the resolved values to a params file and
# re-exec in a fresh session that outlives the old terminal. This script returns at once.
params=$(mktemp "${TMPDIR:-/tmp}/respawn-params.XXXXXX")
log="${TMPDIR:-/tmp}/respawn-$lane.log"
{
  printf 'lane=%q\n' "$lane"
  printf 'ready=%q\n' "$ready"
  printf 'kind=%q\n' "$kind"
  printf 'dir=%q\n' "$dir"
  printf 'disp_label=%q\n' "$disp_label"
  printf 'prompt=%q\n' "$prompt"
  printf 'run_cmd=('
  printf '%q ' "${run_cmd[@]}"
  printf ')\n'
} > "$params"
setsid "$script" --run-detached "$params" > "$log" 2>&1 < /dev/null &
echo "respawn: launched detached succession for $lane ($kind); progress in $log"
