---
doc_id: remote-access
depends_on: [architecture, security, local-dev]
---

# 12 — Reaching the service from outside this laptop

The service was built for one operator and a phone on the same Wi-Fi (`02`
§2.4). Sometimes somebody else needs at it — the mobile developer wants to point
their app at a real catalog, or a colleague wants to look at the console.

Those two are not the same request and do not have the same answer.

## 12.1 What is actually listening

| Port | What | Who may see it |
|---|---|---|
| **5000** | Hosting: the operator SPA, and `/api/**` → the API | The API is **public read-only by design** (`07` §7.1) |
| 5001 | Cloud Functions | The operator's browser, for callables |
| 8080 | **Firestore emulator** | Nobody. No authentication whatsoever |
| 9099 | **Auth emulator** | Nobody. Issues tokens for any account |
| 9199 | **Storage emulator** | Nobody. Read and write, no authentication |
| 4000 | **Emulator UI** | Nobody. A full database console, no login. Bound to `127.0.0.1` since 2026-09-22 (`08` §8.4) |

The emulator suite has **no authentication of its own**. `firestore.rules` and
`storage.rules` govern what the *client SDK* may do; the emulator's own REST
surface on 8080/9199 bypasses them entirely, and the Emulator UI on 4000 is an
unauthenticated administration console. Locally that is fine, and 08 §8.4
binds them to `0.0.0.0` because the phone needs port 5000.

Everything below follows from that table.

## 12.2 The mobile developer: one tunnel to port 5000

This is the case the architecture was designed for. The app depends on nothing
but the REST API (`01` §1.2), the API is read-only and serves published content
only, and every URL it hands out is built from `PUBLIC_BASE_URL` (`02` §2.4
rule 3) — which is exactly the knob a tunnel needs.

**Expose port 5000 and nothing else.**

```bash
# once
curl -L -o cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
chmod +x cloudflared && sudo mv cloudflared /usr/local/bin/

# each session
cloudflared tunnel --url http://localhost:5000
#   →  https://random-words-1234.trycloudflare.com
```

Then point the catalog at it, because every file URL in every response is built
from this value:

```bash
# .env
PUBLIC_BASE_URL=https://random-words-1234.trycloudflare.com
```

and restart:

```bash
npm run dev          # the functions read PUBLIC_BASE_URL at startup
npm run doctor       # confirms the chain, including that the URL answers
```

`npm run doctor` will say *"адрес не из локальной сети — похоже на туннель"* and
then check that the API actually answers there. That check is the point: a
catalog full of `localhost` URLs looks perfectly valid and is completely dead
on the other end.

Your colleague needs nothing but the URL:

```
https://random-words-1234.trycloudflare.com/api/v1/health
https://random-words-1234.trycloudflare.com/api/v1/catalog
```

and `docs/MOBILE-INTEGRATION.md`. HTTPS also means the two iOS `Info.plist` keys
from `05` §5.6 are no longer needed — they exist for plain HTTP on a local
address.

### What you have exposed by doing this

- **The catalog and the published files.** Public and read-only by design.
- **The operator SPA's static files.** It loads and cannot do anything: its
  login needs the Auth emulator on port 9099, which is not tunnelled. It will
  say so rather than hanging.
- **Nothing else.** The tunnel carries one port.

The address is unguessable and lasts until you stop `cloudflared`. That is
appropriate for showing a colleague; it is not a deployment, and `07` §7.2 is
still the list that has to be done before one.

## 12.3 The colleague who wants the console: a private network, not a tunnel

The console needs five ports — 5000, 5001, 8080, 9099, 9199 — because the
browser talks to the emulators directly. Three of them are unauthenticated
admin surfaces.

**Do not put those on the public internet.** Not behind an unguessable URL, not
"just for an hour". Anyone who finds the address can read and write your
Firestore and your Storage, and mint a token for any account.

Use a private network instead. [Tailscale](https://tailscale.com) is the least
work: it is a mesh over WireGuard, both machines join your own network, and
nothing is published.

```bash
# on both machines
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up

# on this laptop: what address the other machine should use
tailscale ip -4          # e.g. 100.101.102.103
```

Then set the base URL to that address and restart:

```bash
# .env
PUBLIC_BASE_URL=http://100.101.102.103:5000
```

Your colleague opens `http://100.101.102.103:5000` and logs in with the
operator account. Every port works, because they are on your network — and
only devices you authorised are.

The same trick serves a phone that is not on your Wi-Fi: install Tailscale on
it and the LAN case becomes the Tailscale case, unchanged.

### If Tailscale is not an option

Screen sharing. The console is a single-operator tool by design (`01` §1.2,
`07` §7.1), and two people editing the same drafts through the same account is
not something this service has ever been asked to handle.

## 12.4 Before any of this becomes permanent

A tunnel for an afternoon is one thing. If the service is going to stay
reachable, `07` §7.2 is the list, and none of it is optional:

the `demo-` project becomes a real one · `FileUrlStrategy` switches from
`proxy` to `signed` · App Check · rate limiting · CORS locked to the web
origin · operator sign-up restricted · budget alerts on Storage egress ·
storage rules reviewed for size and content type · the converter in a
container with its own service account · uploads treated as hostile input to
Blender · Node 22 and `firebase-admin` 14.

Until then the emulator suite is exactly what it says it is: a development
tool, with a development tool's posture.
