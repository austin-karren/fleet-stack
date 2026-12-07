---
name: tailscale-serve
description: "Give the user a tailnet https link for anything running locally — a local app or any other local server (prototype, preview, tool). Use whenever the user needs to open a local server from another device. Triggers: \"give me a link\", \"open this on my phone\", \"share this local server\"."
---

# Tailscale serve

The tailnet is `<tailnet>.ts.net`. Every link you give the user is `https://` on that domain, and you curled it before you post it.

## Repo-specific hosts

A repo that serves several dev apps keeps its hosts and start commands in its own pack, not here. Read that pack's serve skill (its pack names it).

## Any other local server

1. Find the machine name: `tailscale status --self --peers=false` (the second column).
2. Record the current host config: `tailscale serve status`. Pick an https port that it does not list (for example 8443, 10000). A path on 443 is also possible, but many apps break below `/`, so use a port.
3. Serve it in the background: `tailscale serve --bg --https=<port> http://127.0.0.1:<local-port>`.
4. Allow the host in the app. Vite needs `server.allowedHosts` to include `.<tailnet>.ts.net`. Other dev servers have a similar list. A 403 "host not allowed" means this step is missing.
5. Prove it from the box: `curl -s -o /dev/null -w '%{http_code}' https://<machine>.<tailnet>.ts.net:<port>/` returns 2xx/3xx.
6. Post the exact link in chat: `https://<machine>.<tailnet>.ts.net:<port>/`.

If `tailscale serve` says access denied or needs operator rights, stop and report it. The user runs `sudo tailscale set --operator=$USER` once.

## Teardown

Remove only what you added: `tailscale serve --https=<port> off`. Then `tailscale serve status` must match what you recorded in step 2. Some app routes may be served from their own containers (for example `serve-<app>` Podman containers), so host `serve` commands, even `tailscale serve reset`, do not reach them. Use `reset` only when the host config held nothing but your own entries. Never stop a container-backed `serve-*` route. To finish, confirm that any such app URLs still return 2xx/3xx.
