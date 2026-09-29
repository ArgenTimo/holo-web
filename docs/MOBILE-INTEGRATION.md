# holo-web → mobile app

Everything the app is allowed to depend on. The contract is
[`05-api.md`](05-api.md); this is the short version, with the things that
actually go wrong.

---

## 1. Base address

```
{PUBLIC_BASE_URL}/api/v1
```

`PUBLIC_BASE_URL` is the **laptop's address on the Wi-Fi you are both on**, for
example `http://192.168.100.115:5000`. It is not `localhost`: that would be the
phone itself. The operator can read the current value off the header of the web
UI, where it sits next to a copy button.

**Check this before anything else:**

```
GET {PUBLIC_BASE_URL}/api/v1/health   →   {"ok": true, "catalog_version": 4}
```

Open it in the phone's browser first. If the browser cannot open it, the app
will not either, and the problem is the network — see §6.

---

## 2. The catalog

`GET /api/v1/catalog` — one document, everything published. A real response,
trimmed to one entry of each kind:

```json
{
  "manifest_version": 1,
  "catalog_version": 4,
  "generated_at": "2026-09-22T03:47:42Z",
  "rigs": [
    { "id": "rig_humanoid_min_v1", "name": "Humanoid minimal v1", "bone_count": 5, "root_bone": "Hips" }
  ],
  "models": [
    {
      "id": "mdl_01M33K8S9Y3EN2NXY1SKH39F64",
      "kind": "character",
      "name": "Ирис",
      "rig_id": "rig_humanoid_min_v1",
      "version": 2,
      "height_m": 1.2,
      "capabilities": ["pose.library"],
      "min_app_version": "0.0.0",
      "unlocked_by": [],
      "default_animation_id": null,
      "tags": [],
      "thumbnail": {
        "url": "http://192.168.100.115:5000/api/v1/files/models/mdl_01M33K8S9Y3EN2NXY1SKH39F64/v2/thumbnail.png",
        "content_hash": "sha256:f4232e5bad0ee3498f2d43cbe1ef524e9f1dc13196f54e618ad8f459b882d86c",
        "size_bytes": 275
      },
      "files": [
        {
          "format": "glb",
          "url": "http://192.168.100.115:5000/api/v1/files/models/mdl_01M33K8S9Y3EN2NXY1SKH39F64/v2/model.glb",
          "content_hash": "sha256:b79829de5d96be66c6943fccbaeda6d975d845a5cd547f60d0dc154a23bcd246",
          "size_bytes": 7976
        }
      ],
      "published_at": "2026-09-22T03:41:43Z"
    }
  ],
  "animations": [
    {
      "id": "anim_01M33...",
      "name": "Сядь",
      "command": "sit",
      "rig_id": "rig_humanoid_min_v1",
      "category": "pose",
      "loop": false,
      "version": 1,
      "clips": [{ "name": "Sit_Down", "duration_s": 2.4 }],
      "min_app_version": "0.0.0",
      "files": [{ "format": "glb", "url": "...", "content_hash": "sha256:...", "size_bytes": 4516 }],
      "published_at": "2026-09-22T03:44:10Z"
    }
  ]
}
```

The machine-readable version is **`shared/schema/catalog.schema.json`**,
committed in this repository and generated from the types the server actually
uses. A test fails if the two ever disagree, so it is safe to generate models
from.

### Fields worth knowing about

- **`unlocked_by`** is always `[]` today and always present. It is the
  entitlement list for later; treat a non-empty one as "locked".
- **`capabilities`** is a list your app *queries membership of*. **Never switch
  exhaustively over it** — values are added without a contract change. Today:
  `pose.library`, `face.blink_texture`, `garment.baked_sets`.
- **`min_app_version`** above your version means **hide the entry**, not crash.
- **`version`** is per entity. **`catalog_version`** is global and is what §3
  uses.
- **`rig_id` may be `null`**: a static model — a statue, a scan — with no
  skeleton. Show it; play no animation on it (decision 0024).
- **`command`** is the stable key. `name` is for display and *will* change.
- No source file ever appears in `files` — no `.blend`, no `.fbx`. Only runtime
  formats.

### One format at a time

`GET /api/v1/catalog?format=usdz` returns only entries that have that format,
carrying only that format in `files`. Accepted: `glb`, `usdz`, `fbx`, `obj`.
Anything else is `400 BAD_REQUEST`. `obj` is a `.zip` (`.obj`, `.mtl`,
textures) and exists for models only, so `?format=obj` lists no animations.

Useful if the app loads exactly one format: you neither filter nor hear about
files you cannot open.

---

## 3. Sync (05 §5.5)

1. On launch and on foreground: `GET /catalog` with `If-None-Match`.
2. **`304`** → nothing changed, stop. (This is the common case and costs the
   server nothing.)
3. **`200`** → for every file, compare `content_hash` with your cache and
   download only what is missing or different.
4. Entries that disappeared: hide them, delete cached files lazily. **Files
   already downloaded keep working** — a published URL is never revoked.
5. Entries whose `min_app_version` is above yours: hide.
6. Play an animation on a model **only if their `rig_id` match**. Nothing else
   is safe: tracks bind by bone name, and a mismatch is silent — the clip plays
   and the character stands still.
7. Map your UI through `command`, never through `name` or `id`.
8. To offer only what the owner checked on a model: its `approved_animations`
   (or `GET /animations?model_id={id}`). An entry with `same_rig: false` was
   approved on a retargeted preview — rule 6 still decides whether you can
   play it.

### The ETag

`/catalog` answers `ETag: "c4"`. With `?format=usdz` it answers `"c4.usdz"` —
**the format is part of the validator**, because the two responses are different
documents at the same `catalog_version`. Send back whichever one you received;
do not construct it yourself.

### Files

`/files/...` answers `ETag: <content_hash>` and
`Cache-Control: public, max-age=31536000, immutable`. A published path never
changes content, so caching it for ever is correct.

---

## 4. Errors (05 §5.4)

```json
{ "error": { "code": "NOT_FOUND", "message": "Model not found or not published" } }
```

Switch on `code`. The closed set is **`NOT_FOUND`**, **`BAD_REQUEST`**,
**`INTERNAL`**. The `message` is for a human and may change.

The API never returns HTML — if you get any, you did not reach the API (§6).

An id that exists but is not published answers `NOT_FOUND`, the same as one
that does not exist. That is deliberate.

---

## 5. iOS: two `Info.plist` keys, debug build only

The service runs over plain HTTP on a local address. iOS blocks both, and it
does so **without a useful error** — requests simply fail.

```xml
<key>NSAppTransportSecurity</key>
<dict>
  <key>NSAllowsLocalNetworking</key>
  <true/>
</dict>

<key>NSLocalNetworkUsageDescription</key>
<string>Загружает 3D-модели с локального сервера разработки</string>
```

`NSLocalNetworkUsageDescription` triggers the local-network permission prompt on
iOS 14+. If the user declines it, every request fails the same silent way, so
check the setting before suspecting the server.

**Debug build only.** Neither belongs in a build that ships.

---

## 6. When the network is the problem

In order, cheapest first:

1. **Open `{PUBLIC_BASE_URL}/api/v1/health` in the phone's browser.** If that
   fails, nothing else is worth trying.
2. **Same Wi-Fi?** Not one on 5 GHz and one on 2.4 GHz of a router that keeps
   them apart, and not one on a guest network.
3. **Client isolation** (also called AP isolation) on the router stops devices
   talking to each other at all. Common on guest networks and in offices.
4. **The laptop's firewall.** On Ubuntu, `sudo ufw status`; port 5000 has to be
   allowed.
5. **Did `PUBLIC_BASE_URL` change?** A laptop gets a new DHCP address after a
   reconnect, and every URL in the catalog is built from it. The operator's UI
   header shows the current one.
6. **iOS specifically:** §5, and check Settings → your app → Local Network.

Symptom guide:

| What you see | Usually |
|---|---|
| Request times out | Wrong address, client isolation, or firewall |
| Connection refused | The service is not running |
| HTML instead of JSON | You reached something, but not the API — check the path is `/api/v1/…` |
| Works in the browser, not in the app | iOS: §5 |
| Worked yesterday, not today | The laptop's address changed |

---

## 7. What is not settled yet

- **Which runtime format you want.** GLB needs a glTF loader on iOS; USDZ is
  native to RealityKit. The server produces whichever is configured — say which
  and it is a configuration change, not a code change.
- **Four formats are offered** since 2026-09-28 (`decisions/0023`): `glb`,
  `usdz`, `fbx` for models and animations, `obj` (as a `.zip`) for models only.
  **USDZ has still never been opened on a device**, and it carries one clip
  bound to its own skeleton — putting a separate animation onto a USDZ model on
  the device is untested. GLB or FBX, with animations applied by `rig_id`, is
  the path that has been verified end to end.
- **The four endpoints besides `/catalog` and `/files`** (`/health`,
  `/models/{id}`, `/animations`, `/rigs`) have a shape chosen by us, not by
  you. The documented sync flow does not need them. If you want a different
  shape, now is when it is free.
