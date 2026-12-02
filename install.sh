#!/usr/bin/env bash
# install.sh — install fleet-stack on this machine. The only install script.
#
#   ./install.sh            show the plan, ask once, install
#   ./install.sh --yes      install without asking
#   ./install.sh --dry-run  show the plan, change nothing
#   ./install.sh --check    verify an existing install, change nothing
#
# Local, editable install: every entry is a symlink into a repo, so a `git pull` (or an edit)
# is all an update needs. pi picks up edits with /reload.
#
# Registry: ~/.agents/projects.toml (created with a template when missing).
#   [core]      pack = "<path>"                     your core pack (README § Core pack)
#   [<repo>]    remote = "<url>"  pack = "<path>"   one row per project pack
#
# Links, in order. A later entry never shadows an earlier one; an overlay is the one
# sanctioned replacement.
#   ~/.agents/skills/<name>    fleet-stack skills (method/, engineering/); then the core pack's
#                              skills (skills/**/SKILL.md), its skills/overlays/<name> replacing
#                              the fleet-stack skill of that name; then each project pack's skills
#   ~/.agents/bin/<file>       fleet-stack/bin/*, then the core pack's bin/*
#   ~/.agents/AGENTS.md        the core pack's AGENTS.md, when it has one
#   ~/.agents/vendor/mattpocock/PIN   the pinned upstream of the Matt Pocock skills
#   ~/.pi/agent/extensions/<ext>      the pi extensions in pi-extensions/
#   ~/.claude/CLAUDE.md, ~/.claude/skills/<name>   Claude Code adapters
# Links that point into these repos but no longer resolve are removed. Nothing else is touched.
set -euo pipefail

REPO=$(cd "$(dirname "$0")" && pwd)
REGISTRY="$HOME/.agents/projects.toml"
mode=install; yes=0
for a in "$@"; do
  case "$a" in
    --yes|-y) yes=1 ;;
    --dry-run) mode=dry ;;
    --check) mode=check ;;
    -h|--help) sed -n '2,27p' "$0"; exit 0 ;;
    *) echo "install.sh: unknown flag: $a" >&2; exit 2 ;;
  esac
done

# --- output ---------------------------------------------------------------------------------
tui=0; command -v gum >/dev/null 2>&1 && [ -t 0 ] && [ -t 1 ] && tui=1
head1() { [ $tui = 1 ] && gum style --bold --foreground 212 "$*" || echo "== $*"; }
line()  { [ $tui = 1 ] && gum style "  $*" || echo "  $*"; }
dim()   { [ $tui = 1 ] && gum style --faint "  $*" || echo "  $*"; }
die()   { echo "install.sh: $*" >&2; exit 1; }
ask()   {
  [ $yes = 1 ] && return 0
  if [ $tui = 1 ]; then gum confirm "$1"; else read -r -p "$1 [y/N] " r; [[ $r == [yY] ]]; fi
}

# Only the main checkout may install: a worktree's links would go stale when it is removed,
# and a lane running --check from its worktree would read every link as wrong.
common=$(git -C "$REPO" rev-parse --git-common-dir 2>/dev/null || true)
case "$common" in
  .git|"$REPO/.git") ;;
  *) die "run from the main checkout, not a worktree ($REPO; git dir $common)" ;;
esac
command -v python3 >/dev/null || die "python3 is required"

# --- registry -------------------------------------------------------------------------------
if [ ! -e "$REGISTRY" ]; then
  [ $mode = check ] && die "no registry at $REGISTRY (run ./install.sh once)"
  mkdir -p "$(dirname "$REGISTRY")"
  cat > "$REGISTRY" <<'EOF'
# fleet-stack registry. Each pack is a private repo of yours; fleet-stack only links into it.
# Make one with the prompts in ~/fleet-stack/README.md.
#
# [core]
# pack = "~/my-pack"                 # your core pack: AGENTS.md, bin/, skills/, skills/overlays/
#
# [my-repo]
# remote = "https://github.com/me/my-repo"
# pack = "~/project-packs/my-repo-pack"
EOF
  echo "install.sh: wrote a registry template at $REGISTRY (no packs yet)"
fi

# --- what to link: computed once, used by every mode ----------------------------------------
mapfile -t RAW < <(python3 - "$REPO" "$HOME" "$REGISTRY" <<'PY'
import glob, os, re, sys, tomllib
repo, home, registry = sys.argv[1:4]
agents = os.path.join(home, ".agents")
links = {}
def add(src, dst):
    links[dst] = src                           # later entries win: overlays come last

def skill_name(skill_md):
    m = re.search(r"^name:\s*(\S+)", open(skill_md, encoding="utf-8").read(), re.M)
    return m.group(1) if m else os.path.basename(os.path.dirname(skill_md))

try:
    with open(registry, "rb") as fh:
        reg = tomllib.load(fh)
except FileNotFoundError:
    reg = {}
except tomllib.TOMLDecodeError as e:
    print(f"#fatal\tregistry {registry} does not parse: {e}"); sys.exit(0)
core = os.path.expanduser(reg.get("core", {}).get("pack", "") or "")
if core and not os.path.isdir(core):
    print(f"#err\t[core] pack {core} is not a directory"); core = ""
packs = []
for name, row in reg.items():
    if name == "core" or not isinstance(row, dict): continue
    p = os.path.expanduser(row.get("pack", "") or "")
    if p and os.path.isdir(p): packs.append((name, p))
    elif p: print(f"#err\t[{name}] pack {p} is not a directory")
print(f"#core\t{core}")
for n, p in packs: print(f"#pack\t{n}\t{p}")

# 1. fleet-stack
skills = {}
for b in ("method", "engineering"):
    for f in sorted(glob.glob(f"{repo}/skills/{b}/*/SKILL.md")):
        d = os.path.dirname(f); skills[os.path.basename(d)] = d
add(f"{repo}/skills/MATT-POCOCK-SKILLS.md", f"{agents}/skills/MATT-POCOCK-SKILLS.md")
add(f"{repo}/vendor/mattpocock/PIN", f"{agents}/vendor/mattpocock/PIN")
for f in sorted(glob.glob(f"{repo}/bin/*")):
    add(f, f"{agents}/bin/{os.path.basename(f)}")
for f in sorted(glob.glob(f"{repo}/pi-extensions/*.ts")):
    add(f, f"{home}/.pi/agent/extensions/{os.path.basename(f)}")

# 2. the core pack: skills anywhere under skills/ (bucketed or flat), overlays replace, bin and AGENTS.md
if core:
    for f in sorted(glob.glob(f"{core}/skills/**/SKILL.md", recursive=True)):
        d = os.path.dirname(f)
        if "/skills/overlays/" in f: continue
        n = skill_name(f)
        if n in skills:
            print(f"#skip\t{n}: core skill {d} would shadow fleet-stack's (use skills/overlays/{n})"); continue
        skills[n] = d
    for d in sorted(glob.glob(f"{core}/skills/overlays/*/")):
        d = d.rstrip("/"); skills[os.path.basename(d)] = d
    for f in sorted(glob.glob(f"{core}/bin/*")):
        add(f, f"{agents}/bin/{os.path.basename(f)}")
    if os.path.isfile(f"{core}/AGENTS.md"):
        add(f"{core}/AGENTS.md", f"{agents}/AGENTS.md")
        add(f"{agents}/AGENTS.md", f"{home}/.claude/CLAUDE.md")

# 3. project packs: each skill under its frontmatter name; never a shadow
for pname, p in packs:
    for f in sorted(glob.glob(f"{p}/skills/*/SKILL.md")):
        n = skill_name(f)
        if n in skills:
            print(f"#skip\t{n}: pack skill {f} would shadow an installed skill"); continue
        skills[n] = os.path.dirname(f)

for n, d in skills.items():
    add(d, f"{agents}/skills/{n}")
    add(f"{agents}/skills/{n}", f"{home}/.claude/skills/{n}")   # Claude reads through ~/.agents
for dst, src in links.items():
    rel = os.path.relpath(src, os.path.dirname(dst))
    print(f"{dst}\t{rel}")
PY
)
PLAN=(); SKIPS=(); ERRS=(); PACKS=(); CORE=""
for r in "${RAW[@]}"; do
  case "$r" in
    "#skip"*) SKIPS+=("${r#*$'\t'}") ;;
    "#err"*)  ERRS+=("${r#*$'\t'}") ;;
    "#fatal"*) die "${r#*$'\t'}" ;;
    "#core"*) CORE=${r#*$'\t'} ;;
    "#pack"*) PACKS+=("${r#*$'\t'}") ;;
    *) PLAN+=("$r") ;;
  esac
done
ROOTS=("$REPO" "$HOME/.agents"); [ -n "$CORE" ] && ROOTS+=("$CORE"); for p in "${PACKS[@]}"; do ROOTS+=("${p#*$'\t'}"); done
# Roots of past installs: a link into a pack that has since left the registry is stale too.
ROOTS_FILE="$HOME/.agents/.fleet-stack-roots"
OLD_ROOTS=(); [ -r "$ROOTS_FILE" ] && mapfile -t OLD_ROOTS < "$ROOTS_FILE"
STALE_ROOTS=("${ROOTS[@]}"); for r in "${OLD_ROOTS[@]}"; do case " ${ROOTS[*]} " in *" $r "*) ;; *) STALE_ROOTS+=("$r") ;; esac; done
n_skills=$(printf '%s\n' "${PLAN[@]}" | cut -f1 | grep -c "^$HOME/.agents/skills/[^/]*$" || true)
n_skills=$((n_skills - 1))   # MATT-POCOCK-SKILLS.md is a file, not a skill
n_ext=$(printf '%s\n' "${PLAN[@]}" | cut -f1 | grep -c "^$HOME/.pi/agent/extensions/" || true)

# A link under these dirs that points into one of our roots and no longer resolves, or into a
# root that has left the registry (even when it still resolves).
stale() {
  for dir in "$HOME/.agents/skills" "$HOME/.claude/skills" "$HOME/.pi/agent/extensions" "$HOME/.agents/bin"; do
    [ -d "$dir" ] || continue
    for l in "$dir"/*; do
      [ -L "$l" ] || continue
      t=$(readlink -m "$l")
      if [ ! -e "$l" ]; then
        for root in "${STALE_ROOTS[@]}"; do case "$t" in "$root"/*) echo "$l"; break ;; esac; done
      else
        for root in "${STALE_ROOTS[@]}"; do
          case " ${ROOTS[*]} " in *" $root "*) continue ;; esac
          case "$t" in "$root"/*) echo "$l"; break ;; esac
        done
      fi
    done
  done
}
# ~/.agents/bin used to be one link to a repo's bin; it is a directory of links now.
bin_is_link() { [ -L "$HOME/.agents/bin" ]; }
# A link destination that is a real file or directory is never overwritten. While ~/.agents/bin
# is still the old single link, its entries resolve through it and are not real files here.
blocked() {
  for row in "${PLAN[@]}"; do
    dst=${row%%$'\t'*}
    bin_is_link && case "$dst" in "$HOME/.agents/bin/"*) continue ;; esac
    [ -e "$dst" ] && [ ! -L "$dst" ] && echo "$dst"
  done
}
if [ -L "$HOME/.agents/skills" ]; then
  case "$(readlink -f "$HOME/.agents/skills")" in
    "$REPO"|"$REPO"/*) die "$HOME/.agents/skills is a link into this repo; remove it and re-run" ;;
  esac
fi

# --- check ----------------------------------------------------------------------------------
if [ $mode = check ]; then
  bad=0
  for e in "${ERRS[@]}"; do echo "registry: $e"; bad=$((bad+1)); done
  bin_is_link && { echo "$HOME/.agents/bin is a link, not a directory"; bad=$((bad+1)); }
  for row in "${PLAN[@]}"; do
    dst=${row%%$'\t'*}; want=${row#*$'\t'}
    if [ "$(readlink "$dst" 2>/dev/null)" != "$want" ]; then echo "wrong or missing: $dst"; bad=$((bad+1));
    elif [ ! -e "$dst" ]; then echo "unresolved: $dst"; bad=$((bad+1)); fi
  done
  while IFS= read -r l; do [ -n "$l" ] && { echo "stale: $l"; bad=$((bad+1)); }; done < <(stale)
  (cd "$REPO" && python3 scripts/check-plugin.py >/dev/null) || { echo "check-plugin failed"; bad=$((bad+1)); }
  [ $bad = 0 ] && echo "install.sh: ok ($n_skills skills, $n_ext pi extension(s), core: ${CORE:-none}, packs: ${#PACKS[@]})" || echo "install.sh: $bad problem(s)"
  exit $(( bad > 0 ))
fi

# --- plan -----------------------------------------------------------------------------------
mapfile -t STALE < <(stale)
mapfile -t BLOCKED < <(blocked)
head1 "fleet-stack"
line "repo        $REPO"
line "registry    $REGISTRY"
line "core pack   ${CORE:-none (README § Core pack: one prompt makes one)}"
line "packs       ${#PACKS[@]} project pack(s)"
for p in "${PACKS[@]}"; do dim "${p%%$'\t'*}: ${p#*$'\t'}"; done
line "skills      $n_skills, linked into ~/.agents/skills and ~/.claude/skills"
line "pi          $n_ext extension(s) into ~/.pi/agent/extensions (hot reload: /reload)"
for k in "${SKIPS[@]}"; do dim "skip $k"; done
for e in "${ERRS[@]}"; do dim "registry: $e"; done
line "remove      ${#STALE[@]} stale link(s)$(bin_is_link && echo ', and replace the ~/.agents/bin link with a directory')"
for l in "${STALE[@]}"; do dim "$l"; done
if [ ${#BLOCKED[@]} -gt 0 ]; then
  line "blocked     ${#BLOCKED[@]} path(s) exist as real files and will not be replaced:"
  for b in "${BLOCKED[@]}"; do dim "$b"; done
fi
[ $mode = dry ] && { dim "dry run: nothing changed"; exit 0; }
ask "Install?" || { dim "cancelled"; exit 0; }

# --- install --------------------------------------------------------------------------------
bin_is_link && rm "$HOME/.agents/bin"
for l in "${STALE[@]}"; do rm -f "$l"; done
made=0
for row in "${PLAN[@]}"; do
  dst=${row%%$'\t'*}; src=${row#*$'\t'}
  [ -e "$dst" ] && [ ! -L "$dst" ] && continue          # a real file: never replaced
  [ "$(readlink "$dst" 2>/dev/null)" = "$src" ] && continue  # already right
  mkdir -p "$(dirname "$dst")"
  ln -sfn "$src" "$dst"; made=$((made+1))
done
printf '%s\n' "${ROOTS[@]}" > "$ROOTS_FILE"
if "$0" --check >/dev/null; then
  head1 "installed: $made link(s) changed, ${#STALE[@]} removed"
else
  "$0" --check; die "install finished with problems"
fi
