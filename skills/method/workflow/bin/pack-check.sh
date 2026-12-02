#!/usr/bin/env bash
# pack-check.sh <checkout> — the one gate a fleet runs before it spawns anything.
# Runs pack-scaffold.sh, then checks the choices that change how lanes run:
#   tasks: linear | github | markdown  (obsidian refused: not built)
#   stage: shared-machine | hosted | local | none
#   comms, sync, board: none, or a skill dir under the pack holding a SKILL.md
#   lanes: none, or at least one named lane whose skill file exists
# Exit 0 = ready. Exit 1 = stop, with one reason line per problem on stderr.
set -uo pipefail
checkout=${1:?usage: pack-check.sh <checkout>}
here=$(dirname "$0")
out=$("$here/pack-scaffold.sh" "$checkout" 2>&1) || true
pack=$(sed -n 's/^PACK=//p' <<<"$out" | head -1)
[ -n "$pack" ] || { echo "pack-check: scaffold failed: $out" >&2; exit 1; }
bad=0
fail() { echo "pack-check: $1" >&2; bad=1; }

val() { sed -nE "s/^$1:[[:space:]]*([^#[:space:]]+).*$/\1/p" "$pack/choices.md" | head -1; }
tasks=$(val tasks); stage=$(val stage)
case "$tasks" in
  linear|github|markdown) ;;
  obsidian) fail "tasks: obsidian is not built; choose linear, github or markdown" ;;
  *) fail "tasks is not set (linear | github | markdown)" ;;
esac
case "$stage" in
  shared-machine|hosted|local|none) ;;
  *) fail "stage is not set (shared-machine | hosted | local | none)" ;;
esac
for key in comms sync board; do
  v=$(val "$key")
  case "$v" in
    "") fail "$key is not set (none, or a skill dir under the pack)" ;;
    none) ;;
    *) [ -f "$pack/$v/SKILL.md" ] || fail "$key: $v has no SKILL.md under $pack" ;;
  esac
done

if grep -qE '^lanes:[[:space:]]*none[[:space:]]*$' "$pack/choices.md"; then :
else
  names=$("$here/pack-lanes.sh" "$pack" 2>/dev/null) || fail "lanes is not set (none, or name/skill pairs)"
  while IFS= read -r lane; do
    [ -n "$lane" ] || continue
    skill=$(awk -v n="$lane" '
      $1=="-" && $2=="name:" {cur=$3}
      cur==n && $1=="skill:" {print $2; exit}' "$pack/choices.md")
    p=${skill/#\~/$HOME}
    [ -n "$skill" ] && [ -f "$p" ] || fail "lane $lane: skill file missing ($skill)"
  done <<<"$names"
fi

# The scaffold exits 1 whenever a key is blank. Report each open key as a problem.
while IFS= read -r k; do
  fail "$(sed 's/^OPEN /open choice: /' <<<"$k")"
done < <(grep '^OPEN ' <<<"$out")
[ "$bad" -eq 0 ] && echo "pack-check: ready ($pack)"
exit $bad
