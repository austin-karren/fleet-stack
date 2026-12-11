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
# Fail loud when the argument names no terminal: an empty record, an .error object, or a null
# .address is not a terminal. Without this the script fell through to "no cwd"/"0" and some callers
# read a real lane as 0 (dogfood: a probe that matched no terminal printed 0 exit 0).
[ -n "$json" ] || { echo "context-of: no terminal named $lane" >&2; exit 1; }
jq -e '(.error == null) and (.address != null)' <<<"$json" >/dev/null 2>&1 \
  || { echo "context-of: no terminal named $lane" >&2; exit 1; }
# A terminal with no pi process is not a lane: a bash-only pane (argv ["bash"]) shares a cwd with
# real lanes, so the session search below would pick a sibling's file and report its number
# (dogfood: t178, argv ["bash"], cwd ~/fleet-stack, read a sibling's 58043). A pi terminal's argv
# carries a pi token: "pi" or a path ending in "/pi", possibly after an `env VAR=...` prefix or
# inside `bash -c '... exec pi ...'`. But a lane started as plain /bin/bash with pi run in the pane
# (every orchestrator and every hc-send-restarted lane: t154, t184, fiscode t121/t122/t129) has argv
# ["/bin/bash"] and the pi process only in .foreground.argv[0]. Require a pi token in .argv OR in
# .foreground.argv; the legitimate bash-restarted lane (bash -c 'export FLEET_DIR=...; exec pi ...')
# still passes on its argv. Refuse before the session search only when neither carries pi.
# Foreground: check only argv[0] (the executed program), not every element, so a bash pane running
# e.g. `cat pi -` does not pass on a non-program argument (R77). argv keeps the all-elements check
# for the env-prefix and `bash -c '...exec pi...'` cases.
jq -e '([.argv[]?] + [(.foreground.argv[0]? // empty)]) | any(.[]; . == "pi" or endswith("/pi") or test("(^| |/)pi( |$)"))' \
  <<<"$json" >/dev/null 2>&1 \
  || { echo "context-of: no pi session for $lane" >&2; exit 1; }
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

# Context size. Normally: the last assistant message with a usage block, summing the three context
# components (input + cacheRead + cacheWrite). BUT a compaction entry carries no assistant usage, so
# if the lane compacted after its last assistant message the stale pre-compaction number would keep
# reading over the line until the next turn ends (dogfood: t18t compacted from 211108 but context-of
# kept reading 210731). So when the NEWEST assistant-or-compaction record is a compaction, report a
# conservative POST-compaction size instead: a real post figure if the entry carries one, else
# estimate the summary (len/4 chars-per-token, the existing rough rule) plus pi's keepRecentTokens
# default (20000). Still a single integer on stdout; exit 1 when nothing is determinable.
ctx=$(jq -rs '
  (map(select(.type=="message" and .message.role=="assistant" and (.message.usage != null))) | last) as $asst
  | (map(.type) | index("compaction")) as $hasComp
  # Last compaction record, if any (indices gives positions; take the max).
  | ([range(0; length) as $i | select(.[$i].type=="compaction") | $i] | last) as $compIdx
  | ([range(0; length) as $i | select(.[$i].type=="message" and .[$i].message.role=="assistant" and (.[$i].message.usage != null)) | $i] | last) as $asstIdx
  | if $compIdx != null and ($asstIdx == null or $compIdx > $asstIdx) then
      # Compacted after the last assistant usage: report the post-compaction size, not the stale one.
      (.[$compIdx]) as $c
      | (($c.summary // "") | length / 4 | floor) + 20000
    elif $asst != null then
      (($asst.message.usage.input // 0) + ($asst.message.usage.cacheRead // 0) + ($asst.message.usage.cacheWrite // 0))
    else empty end
' "$file" 2>/dev/null || true)

[ -n "$ctx" ] && [ "$ctx" -ge 0 ] 2>/dev/null || { echo "context-of: no usage record in $file" >&2; exit 1; }
echo "$ctx"
