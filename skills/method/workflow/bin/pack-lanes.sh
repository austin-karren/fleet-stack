#!/usr/bin/env bash
# pack-lanes.sh <pack-dir> — print permanent lane names from choices.md, one per line.
# Reads only "name:" lines under the lanes: key. Exit 1 if choices.md is missing or has no lanes.
set -euo pipefail
pack=${1:?usage: pack-lanes.sh <pack-dir>}
file=$pack/choices.md
[ -r "$file" ] || { echo "pack-lanes: no $file" >&2; exit 1; }
names=$(awk '
  /^lanes:/ { on = 1; next }
  on && /^[a-z]/ { on = 0 }
  on && $1 == "-" && $2 == "name:" { print $3 }
' "$file")
if grep -qE '^lanes: *none *$' "$file"; then exit 0; fi   # explicit: this pack runs no permanent lanes
[ -n "$names" ] || { echo "pack-lanes: no lanes in $file" >&2; exit 1; }
printf '%s\n' "$names"
