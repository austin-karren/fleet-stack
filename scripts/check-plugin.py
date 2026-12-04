#!/usr/bin/env python3
"""Check fleet-stack: manifests, buckets, frontmatter and leaks.

Fails (exit 1) when:
  - a manifest lists a path that is not a skill directory;
  - the two manifests (package.json pi.skills, .claude-plugin/plugin.json skills) differ;
  - a skill directory is in no bucket;
  - any tracked file leaks a Slack id, a tailnet host, an email address, or any word
    listed in ~/.config/fleet-stack/leak-words (company, product, teammate and host
    names live there, outside the repo, so the gate itself leaks nothing);
  - a SKILL.md frontmatter block does not parse as YAML (pi then skips the skill
    with a startup warning; an unquoted `description: a: b` is the usual cause).

Runs from anywhere inside the repo. Writes nothing. Run in CI and before a manifest change.
"""
import glob
import json
import os
import re
import subprocess
import sys

BUCKETS = ["method", "engineering"]
PROMOTED_BUCKETS = {"method", "engineering"}

# Leak shapes forbidden in the promoted trees (shipped publicly). Only generic shapes live
# here. The words that would themselves be a leak (company, product, teammate and host
# names) live outside the repo in LEAK_WORDS_FILE, one case-insensitive regex per line,
# '#' comments allowed. Add a name there the day it appears; the repo never carries it.
LEAK_WORDS_FILE = os.path.expanduser("~/.config/fleet-stack/leak-words")
LEAK_EXEMPT: set[str] = set()
LEAK_PATTERNS = [
    # Slack user (U0...) and channel (C0...) ids.
    ("Slack id", re.compile(r"\b[UC]0[A-Z0-9]{8,}\b")),
    ("tailnet host", re.compile(r"\btail[0-9a-f]{5}\.ts\.net\b")),
    # An address; git@ remotes and example.com are documentation, not people.
    ("email address", re.compile(r"\b(?!git@)[A-Za-z0-9._%+-]+@(?!example\.com)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")),
]


def leak_patterns():
    pats = list(LEAK_PATTERNS)
    try:
        with open(LEAK_WORDS_FILE, encoding="utf-8") as fh:
            for raw in fh:
                line = raw.strip()
                if line and not line.startswith("#"):
                    pats.append(("leak word", re.compile(line, re.I)))
    except FileNotFoundError:
        print(f"check-plugin: note: {LEAK_WORDS_FILE} not found; only generic leak shapes checked", file=sys.stderr)
    return pats


def leak_errors():
    errors = []
    pats = leak_patterns()
    # Every tracked file: a repo-specific name in bin/ or notes/ is a leak too. Not glob
    # (it skips dotfiles) and not os.walk (it would read untracked scratch).
    tracked = subprocess.run(["git", "ls-files", "-z"], capture_output=True, check=True).stdout.decode().split("\0")
    for path in sorted(p for p in tracked if p and p not in LEAK_EXEMPT):
            try:
                text = open(path, encoding="utf-8").read()
            except (UnicodeDecodeError, OSError):
                continue
            for i, line in enumerate(text.splitlines(), 1):
                for label, pat in pats:
                    if pat.search(line):
                        errors.append(f"{path}:{i}: {label} leak: {line.strip()}")
    return errors


# Harness-word gate. The promoted skills are harness-neutral: they must not name a specific
# harness's delegation mechanism. The only mapping between the method's roles and a concrete
# harness lives in two documented spots (README § What runs it, the GLOSSARY § Lane entry) plus
# the Claude Code README subsection; none of those are under skills/**, except the GLOSSARY
# lines allowlisted below. Everything else under skills/** uses the neutral "lane" vocabulary.
HARNESS_WORDS = re.compile(r"Skill tool|sub[-_ ]?agents?|\b(agent|task|skill)[-\s]+tool\b|background\s+agents?", re.I)
# Explicit allowlist of (path, whole-stripped-line) pairs: a line in that file whose stripped
# text equals the allowlisted text is fine. Matched by equality, not substring, so an
# allowlisted phrase cannot shield a real violation appended to the same line.
# Kept small and literal. The GLOSSARY § Lane entry maps a lane to a harness with in-process
# subagents; the Worker § Avoid line teaches "sub-agent" as a word to avoid.
HARNESS_WORD_ALLOW = [
    ("skills/method/workflow/GLOSSARY.md", "_Avoid_: sub-agent, sub-space, babysit (as a kind)."),
    ("skills/method/workflow/GLOSSARY.md", "A harness with in-process subagents may use them for a *reader* lane only; a writer must have its own checkout."),
]


def harness_word_errors():
    errors = []
    for path in sorted(glob.glob("skills/**/*.md", recursive=True)):
        try:
            text = open(path, encoding="utf-8").read()
        except (UnicodeDecodeError, OSError):
            continue
        for i, line in enumerate(text.splitlines(), 1):
            if not HARNESS_WORDS.search(line):
                continue
            if any(path == ap and line.strip() == allowed for ap, allowed in HARNESS_WORD_ALLOW):
                continue
            errors.append(f"{path}:{i}: harness word (use neutral 'lane'): {line.strip()}")
    return errors


def frontmatter_errors(paths):
    """Every SKILL.md must open with a YAML block pi can parse.

    pi logs a warning and skips the skill otherwise, so the gate catches it first.
    With pyyaml missing the check falls back to the one shape that bit us: an
    unquoted description holding ': '.
    """
    try:
        import yaml
    except ImportError:
        yaml = None
    errors = []
    for path in sorted(paths):
        text = open(path, encoding="utf-8").read()
        m = re.match(r"---\n(.*?)\n---\n", text, re.S)
        if not m:
            errors.append(f"{path}: no frontmatter block")
            continue
        block = m.group(1)
        if yaml is not None:
            try:
                data = yaml.safe_load(block)
            except yaml.YAMLError as e:
                errors.append(f"{path}: frontmatter does not parse: {str(e).splitlines()[0]}")
                continue
            if not isinstance(data, dict) or not isinstance(data.get("description"), str):
                errors.append(f"{path}: frontmatter needs a description string")
        else:
            for line in block.splitlines():
                if re.match(r"description:\s+[^\"'>|]", line) and ": " in line.split(":", 1)[1]:
                    errors.append(f"{path}: unquoted description contains ': ' (quote it)")
    return errors


def skill_dirs():
    found = {}
    for b in BUCKETS:
        for f in glob.glob(f"skills/{b}/*/SKILL.md"):
            found[os.path.basename(os.path.dirname(f))] = b
    return found


def main():
    top = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True)
    if top.returncode != 0:
        print("check-plugin: not inside a git checkout", file=sys.stderr)
        return 2
    os.chdir(top.stdout.strip())
    errors = []
    skills = skill_dirs()

    uncategorised = [d for d in glob.glob("skills/*/") if os.path.basename(d.rstrip("/")) not in BUCKETS]
    for d in uncategorised:
        if not os.path.isfile(os.path.join(d, "SKILL.md")):
            continue
        errors.append(f"{d} is a skill directory outside every bucket")

    for n, b in skills.items():
        m = re.search(r"^name:\s*(\S+)", open(f"skills/{b}/{n}/SKILL.md").read(), re.M)
        if not m or m.group(1) != n:
            errors.append(f"skills/{b}/{n}: frontmatter name {m.group(1) if m else '(none)'} != directory {n}")

    pi = json.load(open("package.json"))["pi"]["skills"]
    claude = json.load(open(".claude-plugin/plugin.json"))["skills"]
    if pi != claude:
        errors.append("package.json pi.skills and .claude-plugin/plugin.json skills differ")

    listed = set()
    for p in pi:
        if not os.path.isfile(os.path.join(p, "SKILL.md")):
            errors.append(f"manifest lists {p}, which has no SKILL.md")
            continue
        listed.add(os.path.basename(p))

    promoted = {n for n, b in skills.items() if b in PROMOTED_BUCKETS}
    missing_from_manifest = sorted(promoted - listed)
    for n in missing_from_manifest:
        errors.append(f"promoted skill {n} is not in the manifest")

    for n in sorted(promoted):
        txt = open(f"skills/{skills[n]}/{n}/SKILL.md").read()
        mentioned = set(re.findall(r"(?:/skill:|`/?)([a-z][a-z0-9-]+)`?", txt))
        for m in sorted(mentioned & set(skills) - promoted - {n}):
            errors.append(f"promoted skill {n} names {m}, which is not promoted")

    errors.extend(leak_errors())
    errors.extend(harness_word_errors())
    errors.extend(frontmatter_errors(
        [f"skills/{b}/{n}/SKILL.md" for n, b in skills.items()]
    ))

    if errors:
        print("check-plugin: FAIL")
        for e in errors:
            print("  -", e)
        return 1
    print(f"check-plugin: ok ({len(listed)} promoted skills, {len(skills)} total)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
