# Overlays

An overlay replaces one fleet-stack skill with your version, without editing fleet-stack.

```
skills/overlays/<name>/
  SKILL.md        your version; usually "read UPSTREAM.md in full first" plus your deltas
  UPSTREAM.md     a symlink to ~/fleet-stack/skills/<bucket>/<name>/SKILL.md (ls -d ~/fleet-stack/skills/*/<name> finds the bucket)
  <other files>   copied or linked from the original as needed
```

`install.sh` links `~/.agents/skills/<name>` to the overlay, so every tool loads your version.
`bin/mattpocock-skills` treats a directory with `UPSTREAM.md` as an overlay and warns when the
upstream skill changes under it.

Example, from a core pack at `~/my-pack`:

```
mkdir -p ~/my-pack/skills/overlays/code-review
ln -s ~/fleet-stack/skills/method/code-review/SKILL.md ~/my-pack/skills/overlays/code-review/UPSTREAM.md
$EDITOR ~/my-pack/skills/overlays/code-review/SKILL.md
~/fleet-stack/install.sh --yes
```
