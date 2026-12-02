#!/usr/bin/env bash
# fleet-self.sh <lane> — print the fleet dir and lane name from the hc terminal record.
# The terminal record is the only source: argv must contain FLEET_DIR=<abs path>, and the
# label fleet= must equal that path's folder name. Ignores .fleet files and the shell's
# FLEET_DIR. Exit 1 when the terminal is not a fleet lane.
# Prints two lines: FLEET_DIR=<path> and LANE=<name>.
set -euo pipefail
lane=${1:?usage: fleet-self.sh <lane>}
command -v hc >/dev/null || { echo "fleet-self: hc is not on PATH" >&2; exit 1; }
json=$(hc get "$lane" --json 2>/dev/null) || { echo "fleet-self: hc get $lane failed" >&2; exit 1; }

name=$(jq -r '.name // empty' <<<"$json")
label=$(jq -r '.labels.fleet // empty' <<<"$json")
dir=$(jq -r '.argv[]? | select(startswith("FLEET_DIR="))' <<<"$json" | head -1)
dir=${dir#FLEET_DIR=}

[ -n "$name" ] || { echo "fleet-self: $lane has no hc name" >&2; exit 1; }
[ "$name" = "$lane" ] || { echo "fleet-self: hc name '$name' is not '$lane'" >&2; exit 1; }
[ -n "$dir" ] || { echo "fleet-self: $lane argv has no FLEET_DIR" >&2; exit 1; }
[ -d "$dir" ] || { echo "fleet-self: FLEET_DIR $dir is not a directory" >&2; exit 1; }
case "$dir" in
  "$HOME/.claude/fleets"/*) ;;
  *) echo "fleet-self: $dir is not under ~/.claude/fleets" >&2; exit 1 ;;
esac
[ "$label" = "$(basename "$dir")" ] || { echo "fleet-self: label fleet='$label' does not match $(basename "$dir")" >&2; exit 1; }

printf 'FLEET_DIR=%s\nLANE=%s\n' "$dir" "$name"
