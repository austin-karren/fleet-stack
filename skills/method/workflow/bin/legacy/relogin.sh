#!/usr/bin/env bash
# relogin.sh <agent> : exit a limited agent and relaunch it with --resume under the current login
a=$1; model=${2:-claude-opus-5-5[1m]}
info=$(herdr agent get "$a") || { echo "$a: not found"; exit 1; }
sid=$(jq -r .result.agent.agent_session.value <<<"$info"); pane=$(jq -r .result.agent.pane_id <<<"$info")
herdr agent send-keys "$a" esc >/dev/null 2>&1; sleep 1; herdr agent send-keys "$a" esc >/dev/null 2>&1; sleep 1
herdr agent prompt "$a" "/exit" >/dev/null 2>&1; sleep 3
herdr pane read "$pane" --source visible --lines 12 | grep -q 'Exit and stop tasks' && { herdr pane send-keys "$pane" enter >/dev/null; sleep 3; }
for i in 1 2 3 4 5; do herdr agent get "$pane" >/dev/null 2>&1 || break; sleep 2; done
herdr agent start "$a" --kind claude --pane "$pane" -- --resume "$sid" --model "$model" --effort low --permission-mode auto >/dev/null 2>&1 && echo "$a: relaunched ($sid)" || echo "$a: FAILED ($pane)"
