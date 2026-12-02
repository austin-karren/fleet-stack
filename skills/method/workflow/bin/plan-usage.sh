#!/usr/bin/env bash
# plan-usage.sh [--json] — Claude plan usage from the newest claude-code.rate-limit
# diagnostic in any pi session. Prints one line; exit 2 when RED (a window >= 0.9 or
# status != allowed), 1 when no record exists.
set -euo pipefail
dir="${PI_SESSIONS_DIR:-$HOME/.pi/agent/sessions}"

# The 20 most recently written sessions hold the newest record; pick it by its own timestamp.
mapfile -t files < <(ls -t "$dir"/*/*.jsonl 2>/dev/null | head -20)
[ ${#files[@]} -gt 0 ] || { echo "plan-usage: no pi sessions in $dir" >&2; exit 1; }

rec=$(grep -h '"claude-code.rate-limit"' "${files[@]}" 2>/dev/null \
  | jq -c '.message.diagnostics[]? | select(.type == "claude-code.rate-limit")' 2>/dev/null \
  | jq -sc 'max_by(.timestamp) // empty')
[ -n "$rec" ] || { echo "plan-usage: no claude-code.rate-limit record" >&2; exit 1; }

if [ "${1:-}" = "--json" ]; then echo "$rec"; fi

read -r h_u h_r w_u w_r status age red < <(jq -r '
  .details as $d
  | ($d.unifiedWindows.five_hour // {}) as $h
  | ($d.unifiedWindows.seven_day // {}) as $w
  | [ ($h.utilization // -1), ($h.resetsAt // 0), ($w.utilization // -1), ($w.resetsAt // 0),
      ($d.status // "unknown"),
      ((now - .timestamp / 1000) / 60 | floor),
      (if ($h.utilization // 0) >= 0.9 or ($w.utilization // 0) >= 0.9 or ($d.status != "allowed")
       then "RED" else "ok" end) ] | @tsv' <<<"$rec")

pct() { awk -v u="$1" 'BEGIN { if (u < 0) print "?"; else printf "%d%%", u * 100 + 0.5 }'; }
at() { [ "$1" -gt 0 ] && date -d "@$1" '+%a %H:%M' || echo "?"; }

line="5h $(pct "$h_u") (resets $(at "$h_r")) | 7d $(pct "$w_u") (resets $(at "$w_r")) | $status | ${age}m ago"
[ "$red" = RED ] && line="RED $line"
echo "$line"
[ "$red" = RED ] && exit 2 || exit 0
