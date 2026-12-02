#!/usr/bin/env bash
# handoff.sh <lane> <judgement.md> — a lane writes its own HANDOFF.md, then emits HANDOFF.
# Run by the lane at its context limit. The script gathers the facts (git, roster row, log
# tail, unread inbox); the judgement file supplies only the sections that need a model.
# Resolves the fleet from the lane's hc terminal (`fleet-self.sh`), not from the shell.
# Writes <lane folder>/HANDOFF.md and sends `HANDOFF <path>` to the lane's parent: the agent named
# by a "Parent:" or "Return to:" line in its BRIEF.md, else the orchestrator.
# Exit 2 when a judgement section is missing or empty (nothing is written or sent).
set -euo pipefail
lane=${1:?usage: handoff.sh <lane> <judgement.md>}
judge=${2:?usage: handoff.sh <lane> <judgement.md>}
self=$(dirname "$0")/fleet-self.sh
[ -x "$self" ] || { echo "handoff: missing $self" >&2; exit 1; }
FLEET_DIR=
got=
while IFS= read -r line; do
  case "$line" in
    FLEET_DIR=*) FLEET_DIR=${line#FLEET_DIR=} ;;
    LANE=*) got=${line#LANE=} ;;
  esac
done < <("$self" "$lane")
[ -n "$FLEET_DIR" ] && [ "$got" = "$lane" ] || { echo "handoff: fleet-self returned nothing for $lane" >&2; exit 1; }
export FLEET_DIR   # event.sh reads it from the environment
dir="$FLEET_DIR/dispatchers/$lane"
if [ ! -d "$dir" ]; then
  dir=$(ls -d "$FLEET_DIR"/dispatchers/*/workers/"$lane" 2>/dev/null | head -1 || true)
fi
[ -n "$dir" ] && [ -d "$dir" ] || { echo "handoff: no lane folder for $lane under $FLEET_DIR" >&2; exit 1; }
parent=""
if [ -r "$dir/BRIEF.md" ]; then
  parent=$(sed -nE 's/^(Parent|Return to):[[:space:]]*([A-Za-z0-9_-]+).*/\2/p' "$dir/BRIEF.md" | head -1 || true)
fi
[ -n "$parent" ] || parent=orchestrator
[ -r "$judge" ] || { echo "handoff: cannot read $judge" >&2; exit 1; }

# Required judgement sections: each must exist and have body text before the next heading.
for sec in "In progress" "Next" "Risks"; do
  body=$(awk -v s="## $sec" '
    $0 == s { on = 1; next }
    /^## / { on = 0 }
    on { print }' "$judge" | grep -v '^[[:space:]]*$' || true)
  [ -n "$body" ] || { echo "handoff: judgement section '## $sec' is missing or empty in $judge" >&2; exit 2; }
done

# Facts the script gathers, so the lane does not spend tokens on them.
cwd=$(hc get "$lane" --json 2>/dev/null | jq -r '.cwd // empty' 2>/dev/null || true)
if [ -n "$cwd" ] && git -C "$cwd" rev-parse --git-dir >/dev/null 2>&1; then
  git_facts=$(printf 'Worktree: %s\nBranch: %s\nHead: %s\n\n%s' "$cwd" \
    "$(git -C "$cwd" branch --show-current 2>/dev/null)" \
    "$(git -C "$cwd" rev-parse --short HEAD 2>/dev/null)" \
    "$(git -C "$cwd" status --short 2>/dev/null | head -20)")
else
  git_facts="Worktree: unknown (hc has no cwd for $lane)"
fi
roster_row=$(grep -F "| $lane |" "$FLEET_DIR/ROSTER.md" 2>/dev/null | head -1 || true)
log_tail=$(tail -n 12 "$dir/log.md" 2>/dev/null || echo "(no log.md)")
inbox=$(find "$dir/inbox" -maxdepth 1 -type f -printf '%f\n' 2>/dev/null | sort || true)
[ -n "$inbox" ] || inbox="(none)"

out="$dir/HANDOFF.md"
tmp=$(mktemp "$dir/.HANDOFF.XXXXXX")
{
  echo "# HANDOFF: $lane"
  echo
  echo "Written $(date -u +%Y-%m-%dT%H:%M:%SZ) by $lane at its context limit. A successor resumes from \`$dir\`."
  echo
  echo "## Facts (script)"
  echo
  echo '```'
  echo "$git_facts"
  echo '```'
  echo
  echo "Roster row: ${roster_row:-(none)}"
  echo
  echo "Unread inbox:"
  echo '```'
  echo "$inbox"
  echo '```'
  echo
  echo "Log tail:"
  echo '```'
  echo "$log_tail"
  echo '```'
  echo
  # Judgement sections come from the lane, verbatim, after the facts.
  cat "$judge"
  echo
} > "$tmp"
mv "$tmp" "$out"

# The HANDOFF event takes the path. Event file: first line is the event, body is empty.
ev=$(mktemp "${TMPDIR:-/tmp}/handoff-event.XXXXXX")
trap 'rm -f "$ev"' EXIT
echo "HANDOFF $out" > "$ev"
"$FLEET_DIR/bin/event.sh" "$parent" "$lane" "$ev"
echo "handoff: wrote $out and sent HANDOFF to $parent"
