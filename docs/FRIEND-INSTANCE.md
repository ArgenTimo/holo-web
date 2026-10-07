# The friend's instance

A separate, stable copy of the public API for the friend writing the app —
so that our development (emulator restarts, rebuilds, half-done work) never
breaks his.

## Run it

```bash
npm run friend            # in a terminal of its own; keep it running
```

It prints the address to send: the guide is `…/api-docs/guide.html`, Swagger
`…/api-docs/`, the API `…/api/v1/…`. With a quick tunnel the address is new
each time **this command** starts — so start it once and leave it.

## Give the friend new content

Publish in the console as usual, then:

```bash
npm run friend:release    # needs the dev stand (npm run dev / npm run share) running
```

It copies the published models and animations (records and files, every
version), rigs, approvals, effect tracks, contact points and the effect
presets in the app's UI (only those — the rest are the studio's work in
progress; decision 0034) into
`.friend/releases/<time>/` and switches `.friend/current`. The running
instance picks it up within seconds; `catalog_version` changes, the address
does not. The friend's app sees the change on its next catalog request.

## What is separate

| | Dev stand (`npm run dev` / `share`) | Friend's instance (`npm run friend`) |
|---|---|---|
| Port | 5000 (Hosting emulator) | 5100 (`FRIEND_PORT`) |
| Code | live, rebuilt as we work | bundled once at start into `.friend/app/server.cjs` |
| Data | Firestore/Storage emulators | the current release's files |
| Tunnel | `.share/url` | `.friend/url`, HTTP/2 (not QUIC: it dropped every few hours) |
| Swagger/guide | `/api-docs/` | `/api-docs/`, `/api-docs/guide.html`, `/api-docs/mobile.html` |

The API is the same code (`createApi`, `buildCatalog`), fed from the release.
Swagger UI is vendored (no CDN: cdn.jsdelivr.net is blocked or flaky in some
countries, where the page stayed blank). The guide is rendered from
`docs/API-GUIDE.md` and `docs/MOBILE-INTEGRATION.md` by `npm run docs`.

## A permanent address

A quick tunnel's address changes when `npm run friend` restarts. For one
that never changes: a Cloudflare named tunnel pointing at
`http://127.0.0.1:5100`, and in `.env`:

```
FRIEND_TUNNEL_TOKEN=…
FRIEND_PUBLIC_URL=https://api.example.com
```

## If the friend sees nothing

1. `curl $(cat .friend/url)/api/v1/health` — no answer: is `npm run friend` running?
2. `.friend/cloudflared.log` — tunnel errors.
3. The catalog is empty: nothing published, or no release since — publish, then `npm run friend:release`.
