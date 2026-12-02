#!/usr/bin/env bash
# project-resolve.sh [checkout] — print the agent pack path for a git checkout.
# project-resolve.sh --core    — print the core pack path ([core] in the registry).
# Matches origin against ~/.agents/projects.toml. Exit 1 if the remote (or [core]) is not registered.
# Prints one line: PACK=<abs path>
set -euo pipefail
toml=${PROJECTS_TOML:-$HOME/.agents/projects.toml}
if [ "${1:-}" = --core ]; then
  [ -r "$toml" ] || { echo "project-resolve: cannot read $toml" >&2; exit 1; }
  core=$(python3 -c 'import sys,tomllib,os; d=tomllib.load(open(sys.argv[1],"rb")); p=d.get("core",{}).get("pack",""); print(os.path.expanduser(p)) if p else sys.exit(1)' "$toml") || { echo "project-resolve: no [core] pack in $toml" >&2; exit 1; }
  [ -d "$core" ] || { echo "project-resolve: [core] pack $core is not a directory" >&2; exit 1; }
  printf 'PACK=%s\n' "$core"; exit 0
fi
checkout=${1:-.}
git -C "$checkout" rev-parse --git-dir >/dev/null 2>&1 || { echo "project-resolve: $checkout is not a git checkout" >&2; exit 1; }
raw=$(git -C "$checkout" remote get-url origin 2>/dev/null) || { echo "project-resolve: no origin in $checkout" >&2; exit 1; }

# git@github.com:Org/repo.git and https://github.com/Org/repo.git both become github.com/Org/repo
# git@host:Org/repo.git, ssh://git@host/Org/repo.git and https://host/Org/repo.git all become host/org/repo
norm=$(printf '%s' "$raw" | sed -E 's#^git@([^:]+):#https://\1/#; s#^ssh://(git@)?#https://#; s#^(https://[^/:]+):[0-9]+/#\1/#; s#^http://#https://#; s#\.git$##; s#/$##' | tr 'A-Z' 'a-z')
key=${norm#https://}

[ -r "$toml" ] || { echo "project-resolve: cannot read $toml" >&2; exit 1; }

pack=$(python3 - "$toml" "$key" <<'PY'
import os, re, sys, tomllib
path, key = sys.argv[1], sys.argv[2]
try:
    with open(path, "rb") as f:
        data = tomllib.load(f)
except tomllib.TOMLDecodeError as e:
    print(f"project-resolve: {path} does not parse: {e}", file=sys.stderr)
    sys.exit(3)
for name, row in data.items():
    if name == "core" or not isinstance(row, dict):
        continue
    remote = row.get("remote", "").removesuffix(".git").rstrip("/")
    remote = re.sub(r"^ssh://(git@)?", "", remote).removeprefix("https://").removeprefix("http://")
    remote = re.sub(r"^([^/:]+):[0-9]+/", r"\1/", remote)
    remote = re.sub(r"^git@([^:]+):", r"\1/", remote).lower()
    if remote == key:
        print(os.path.expanduser(row.get("pack", "")))
        sys.exit(0)
sys.exit(1)
PY
) || { rc=$?; [ "$rc" = 3 ] && exit 1; echo "project-resolve: no pack for $key" >&2; exit 1; }

[ -n "$pack" ] || { echo "project-resolve: registry row for $key has no pack path" >&2; exit 1; }
printf 'PACK=%s\n' "$pack"
