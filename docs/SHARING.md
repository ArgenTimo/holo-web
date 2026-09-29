---

> **For the friend's app, use the separate instance: `npm run friend` — see [FRIEND-INSTANCE.md](FRIEND-INSTANCE.md).** This page is about sharing the dev stand itself.
doc_id: sharing
audience: owner, and the person the link is sent to
depends_on: [remote-access, api]
---

# Sharing the catalog with someone outside your network

The service runs on this laptop. `npm run share` puts its read-only API on a
public HTTPS address, so somebody in another country can fetch the published
models and animations. Why it is safe to expose that one port and no other is
in `12` §12.1–12.2.

Verified on 2026-09-28: a model and a separate animation were uploaded,
converted and published, then the catalog and all three files were
downloaded through the public address with matching `content_hash`, from this
machine and from outside it.

## For you: start, fill, send

```bash
npm run share          # instead of npm run dev
npm run seed           # first time only: operator account and a sample rig
```

`share` downloads `cloudflared` into `.tools/bin` the first time (no sudo, no
account), opens a tunnel to port 5000, and starts the whole service with
`PUBLIC_BASE_URL` set to the tunnel's address for this session. `.env` is not
changed. When the API answers through the tunnel, the terminal prints:

```
 Сервис доступен из интернета. Отправьте другу:
   https://<random-words>.trycloudflare.com/api/v1/catalog
```

Send that link, the Swagger page `https://<random-words>.trycloudflare.com/api-docs/`,
and the section below. Then add content in the operator UI at
<http://localhost:5173> (or `WEB_PORT`), which stays private to this laptop:

1. **Риги** → create the rig: its bone names are what models and animations
   are checked against (`04` §4.6).
2. **Загрузить** a model (`.glb`, `.fbx`, `.blend`, `.usdz`, or a `.zip` with
   textures). Wait for the converter, open the model, take the preview in the
   viewer, **Опубликовать**.
3. **Загрузить** an animation on the same rig, give it a **command** (the
   stable name the client maps to, e.g. `sit`), **Опубликовать**.

A published entry is in the friend's next `GET /catalog`. Nothing is visible
to them until it is published.

`npm run doctor` in a second terminal checks the chain, including the public
address.

### Logging in to the operator UI

The account is the `OPERATOR_EMAIL` and `OPERATOR_PASSWORD` from `.env`;
`npm run seed` creates it, or resets its password to the one in `.env`, and is
safe to run again. The UI is at `http://localhost:5173` (or the `WEB_PORT`
given at start) and, the same build, at `http://localhost:5000`. If 5173 is
taken by another project, `WEB_PORT=5180 npm run share`.

### What to know

- **The link changes on every `npm run share`.** A quick tunnel is a new random
  address each time. Stopping the service (Ctrl+C) kills the link; start it
  again and send the new one. Everything published is still there — only the
  host part of the URLs changes, and the catalog is rebuilt with it.
- **The laptop has to be on and awake**, with this terminal open.
- **What is exposed**: the API, the Swagger page, and the operator UI's static files. The UI loads
  for a stranger but cannot log in — the Auth emulator is not tunnelled. The
  database, storage and the emulator panel are not reachable through the link
  (checked: their paths return the UI's `index.html`, not data).
- **Anyone with the link can download what you published.** The address is
  unguessable, not secret. Do not publish what you would not hand over.
- Cloudflare's quick tunnels are for testing: no uptime guarantee, and
  Cloudflare may rate-limit them.

### A permanent address (optional, not verified here)

For a link that survives restarts you need a Cloudflare account and a domain
on it. In the Cloudflare dashboard, Zero Trust → Networks → Tunnels → create a
tunnel, add a public hostname pointing at `http://127.0.0.1:5000`, and copy
the token. Then in `.env`:

```bash
SHARE_TUNNEL_TOKEN=eyJ...           # the tunnel's token — a secret
SHARE_PUBLIC_URL=https://holo.example.com
```

`npm run share` then runs that tunnel instead of a quick one, with the same
address every time. This path is written but has not been run against a real
Cloudflare account.

## For the friend

Everything is plain HTTPS GET, JSON, no authentication. Replace `BASE` with the
link you were sent, without `/api/v1/catalog`.

**Interactive documentation (Swagger UI): `BASE/api-docs/`** — every endpoint,
every field, and a "Try it out" button that calls the live API. The OpenAPI
description itself is `BASE/api-docs/openapi.json`, for code generators and
Postman.

| Request | Returns |
|---|---|
| `GET BASE/api/v1/health` | `{"ok": true, "catalog_version": n}` — is the service up |
| `GET BASE/api/v1/catalog` | Everything published: `rigs`, `models`, `animations` |
| `GET BASE/api/v1/models/{id}` | One model |
| `GET BASE/api/v1/animations?rig_id={id}` | Animations, optionally for one rig |
| `GET BASE/api/v1/animations?model_id={id}` | Animations the owner approved for that model |
| `GET BASE/api/v1/effect-tracks/{model}/{animation}` | Where the holo glitch goes for that pair — linked from the model's `effects` |
| `GET BASE/api/v1/rigs` | Rigs used by published content |
| the `url` of any file in the catalog | The file itself |
| `GET BASE/api/v1/catalog?format=fbx` | The same, with only one format in every `files` list |

```bash
curl -s BASE/api/v1/catalog | jq '.models[] | {id, name, rig_id, glb: .files[0].url}'
curl -s BASE/api/v1/catalog | jq '.animations[] | {id, name, command, rig_id}'
curl -O "<a files[].url from the catalog>"
```

- **Every model comes in four formats, every animation in three.** Each entry's
  `files` lists them; pick by `format`:

  | `format` | File | Model | Animation |
  |---|---|---|---|
  | `glb` | `model.glb` — glTF binary, textures inside | yes | yes |
  | `fbx` | `model.fbx` — textures embedded, one take per clip | yes | yes |
  | `usdz` | `model.usdz` — Apple's format; carries **one** clip | yes | yes |
  | `obj` | `model.obj.zip` — `model.obj` + `model.mtl` + textures; rest pose, no skeleton | yes | **no** — OBJ cannot hold an animation |

  `?format=obj` on the catalog therefore lists models only.
- **Models and animations are separate files.** A model is a skinned
  character. An animation is the same skeleton with its clips, no mesh. Play
  an animation on a model **only when their `rig_id` match** — bone names are
  identical then, so a loader can bind the clip to the model's skeleton by
  name (three.js: `AnimationMixer` on the model's scene with the clip from the
  animation's `.glb`; Unity: the model's `.fbx` and the animation's `.fbx` on
  the same avatar).
- **Use `command` to refer to an animation in code**, not `name` or `id`.
  Names are for display and may change.
- **Files never change once published.** A file URL always returns the same
  bytes (`content_hash` is their sha256), so cache them forever. A new version
  of a model gets a new URL.
- **Checking for updates**: send the catalog's `ETag` back as
  `If-None-Match`; `304` means nothing changed. Or compare `catalog_version`.
- **Errors** are JSON: `{"error": {"code": "NOT_FOUND" | "BAD_REQUEST" | "INTERNAL", "message": "..."}}`.
- **The address is temporary.** If requests start failing to connect, the
  owner has restarted the service and has a new link.
- CORS is open (`Access-Control-Allow-Origin: *`), so a web page on any origin
  can call the API.

The full contract is `docs/05-api.md`; the JSON Schema of the catalog is
`shared/schema/catalog.schema.json`; the mobile-client guide is
`docs/MOBILE-INTEGRATION.md`.
