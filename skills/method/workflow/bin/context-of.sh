#!/usr/bin/env bash
# context-of.sh <lane> — print the lane's current context size in tokens (one integer).
# The CONTEXT-METER instrument, shared by the sweep and event.sh so both read context the same
# way. Resolves the lane's cwd from its hc record, finds the newest pi session file for that cwd,
# takes the last assistant message that carries a usage block, and sums
# input + cacheRead + cacheWrite. Exit 1 (nothing printed) when the context cannot be determined.
set -euo pipefail
lane=${1:?usage: context-of.sh <lane>}
command -v hc >/dev/null || { echo "context-of: hc is not on PATH" >&2; exit 1; }
command -v jq >/dev/null || { echo "context-of: jq is not on PATH" >&2; exit 1; }

json=$(hc get "$lane" --json 2>/dev/null) || { echo "context-of: hc get $lane failed" >&2; exit 1; }
cwd=$(jq -r '.cwd // empty' <<<"$json")
[ -n "$cwd" ] || { echo "context-of: no cwd for $lane" >&2; exit 1; }

# A lane started with --session names its session file in argv; prefer that path when present.
file=
sessarg=$(jq -r '.argv as $a | ($a | index("--session")) as $i | if $i == null then empty else ($a[$i + 1] // empty) end' <<<"$json" 2>/dev/null || true)
[ -n "$sessarg" ] && [ -f "$sessarg" ] && file="$sessarg"

if [ -z "$file" ]; then
  # Session slug: cwd with every "/" turned into "-", wrapped in "-" ... "--".
  slug="-${cwd//\//-}--"
  dir="$HOME/.pi/agent/sessions/$slug"
  [ -d "$dir" ] || { echo "context-of: no session dir for $cwd" >&2; exit 1; }
  file=$(ls -t "$dir"/*.jsonl 2>/dev/null | head -1 || true)
  [ -n "$file" ] || { echo "context-of: no session file in $dir" >&2; exit 1; }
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
