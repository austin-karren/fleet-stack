#!/usr/bin/env bash
# pi-send.sh <terminal> <text>
# Sends a pi slash command (/skill:<name> args, /compact, /model, /quit) to a pi terminal.
# Inside an hc terminal, hc send wraps the text in <hc from> tags, so pi's command parser
# never sees the slash and the model reads it as chat. Sent with the hc terminal variables
# unset, the text arrives bare. Plain prompts can use hc send directly.
set -eu
exec env -u HC_SCOPE -u HC_TERMINAL_SOCKET -u HC_TERMINAL_ID hc send "$1" "$2"
