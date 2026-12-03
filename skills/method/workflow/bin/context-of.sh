#!/usr/bin/env bash
# context-of.sh <lane> — print the lane's current context size in tokens (one integer).
# The CONTEXT-METER instrument, shared by the sweep and event.sh so both read context the same
# way. Takes the last assistant message that carries a usage block and sums
# input + cacheRead + cacheWrite. Exit 1 (nothing printed) when the context cannot be determined.
#
# The hard part is picking the lane's OWN session when several lanes share a cwd (a dispatcher and
# its workers in the same worktree): the newest .jsonl for the cwd is often a sibling's, which
# under-reads badly (a dispatcher truly at 530k read a worker's 73k). pi writes one session file
# per terminal, started within a second of the terminal. So match the file whose start timestamp
# is closest to the terminal's hc `created_ms` and not before it. A lane resumed with --session
# names its file in argv; prefer that. Refuse (exit 1) rather than guess when nothing matches.
set -euo pipefail
lane=${1:?usage: context-of.sh <lane>}
command -v hc >/dev/null || { echo "context-of: hc is not on PATH" >&2; exit 1; }
command -v jq >/dev/null || { echo "context-of: jq is not on PATH" >&2; exit 1; }

json=$(hc get "$lane" --json 2>/dev/null) || { echo "context-of: hc get $lane failed" >&2; exit 1; }
cwd=$(jq -r '.cwd // empty' <<<"$json")
[ -n "$cwd" ] || { echo "context-of: no cwd for $lane" >&2; exit 1; }
created=$(jq -r '.created_ms // empty' <<<"$json")

# A lane started with --session names its session file in argv; prefer that path when present.
file=
sessarg=$(jq -r '.argv as $a | ($a | index("--session")) as $i | if $i == null then empty else ($a[$i + 1] // empty) end' <<<"$json" 2>/dev/null || true)
[ -n "$sessarg" ] && [ -f "$sessarg" ] && file="$sessarg"

if [ -z "$file" ]; then
  # Session slug: cwd with every "/" turned into "-", wrapped in "-" ... "--".
  slug="-${cwd//\//-}--"
  dir="$HOME/.pi/agent/sessions/$slug"
  [ -d "$dir" ] || { echo "context-of: no session dir for $cwd" >&2; exit 1; }
  if [ -n "$created" ]; then
    # The lane's own session: smallest non-negative (start_ms - created_ms). pi starts the
    # session a few hundred ms after the terminal, so a tiny positive delta is the own file; a
    # small negative slack (2s) tolerates clock skew but not a sibling started seconds apart.
    best=; bestdelta=
    for f in "$dir"/*.jsonl; do
      [ -f "$f" ] || continue
      ts=$(head -1 "$f" | jq -r '.timestamp // empty' 2>/dev/null) || continue
      [ -n "$ts" ] || continue
      ms=$(date -u -d "$ts" +%s%3N 2>/dev/null) || continue
      delta=$((ms - created))
      [ "$delta" -lt -2000 ] && continue   # started well before the terminal: not ours
      if [ -z "$bestdelta" ] || [ "$delta" -lt "$bestdelta" ]; then bestdelta=$delta; best=$f; fi
    done
    file=$best
  fi
  # Fallback: the newest file whose first user message mentions the lane name.
  if [ -z "$file" ]; then
    while IFS= read -r f; do
      first=$(jq -rc 'select(.type=="message" and .message.role=="user") | .message.content' "$f" 2>/dev/null | head -1 || true)
      case "$first" in *"$lane"*) file=$f; break;; esac
    done < <(ls -t "$dir"/*.jsonl 2>/dev/null)
  fi
  [ -n "$file" ] || { echo "context-of: no session file for $lane in $dir (ambiguous; not guessing)" >&2; exit 1; }
fi

# Last record that is an assistant message with a usage block; sum the three context components.
ctx=$(jq -rs '
  map(select(.type=="message" and .message.role=="assistant" and (.message.usage != null)))
  | last
  | if . == null then empty
    else ((.message.usage.input // 0) + (.message.usage.cacheRead // 0) + (.message.usage.cacheWrite // 0))
    end
' "$file" 2>/dev/null || true)

[ -n "$ctx" ] && [ "$ctx" -ge 0 ] 2>/dev/null || { echo "context-of: no usage record in $file" >&2; exit 1; }
echo "$ctx"
