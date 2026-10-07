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

`/catalog` answers `ETag: "c4s4"` (opaque; `s4` is the catalog shape revision). With `?format=usdz` it answers `"c4s4.usdz"` —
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

---

## 8. Effects: the holo glitch (decision 0027)

Where an animation breaks the model — a knee collapses, a shoulder stretches,
a joint folds, a hand goes through a thigh — the owner wants a hologram
glitch instead of the broken geometry, **only there and only for such bugs:
ordinary movement never glitches.** The service finds those places; you
only draw them. You do not have to detect anything on the device.

### What you get

```jsonc
// GET /catalog
{
  "effects": [                       // every effect the service knows
    { "id": "holo_glitch", "name": "Голо-глитч", "trigger": "deformation",
      "params": { "color": "#63e6ff", "color2": "#ff4fd8", "opacity": 0.35, "block_px": 2, "dropout": 0.35,
                  "jitter_m": 0.012, "flicker_hz": 14, "scanlines_per_m": 180, "falloff": 0.35 } }
  ],
  "models": [{
    "id": "mdl_…",
    "effects": [                     // turned on for this model; [] when none
      { "effect_id": "holo_glitch",
        "settings": {                // set by the owner per model — see "Drawing it"
          "sensitivity": 0.5, "strength": 0.5, "min_duration_s": 0.2,
          "fade_s": 0.15, "radius_scale": 1, "style": "pixels" },
        "tracks": [ { "animation_id": "anim_…", "url": "BASE/api/v1/effect-tracks/mdl_…/anim_…",
                      "content_hash": "sha256:…", "size_bytes": 2048 } ] }
    ]
  }]
}

// GET <track url>
{
  "format": "holo-effect-track", "version": 1, "effect": "holo_glitch",
  "model_id": "mdl_…", "animation_id": "anim_…",
  "clips": [{
    "clip": "Kneel",                 // the clip's name in the animation file
    "duration_s": 2.9, "fps": 15,
    "volumes": [{
      "bone": "calf_r",              // node name, as in the model file
      "center": [0.01, -0.02, 0.0],  // in that bone's space at bind, metres
      "radius": 0.14,                // metres
      "intensity": [0, 0, 0.3, 0.8, 1, …],   // how broken, 0..1, one per frame at fps
      "peak": 1, "reason": "collapse"        // collapse | stretch | crease | intersect; for people
    }]
  }]
}
```

- Skip an `effect_id` you have no renderer for — more will come, with other
  `trigger`s.
- An animation with no track in the list: not analysed yet — play it plain.
  A track with no volumes: analysed, nothing to cover.
- Cache a track by `content_hash`, like files. It changes when the model or
  the animation is re-published (the catalog version moves with it).

### Drawing it

**Once per track and settings** (not per frame), for each volume, turn its
scores into what is drawn — `glitchTimeline` in `shared/src/effects.ts`:

```
# 1. from which bugs, how hard
threshold = 0.6 × (1 − sensitivity)
gain      = 0.4 + 1.2 × strength + 0.4 × (sensitivity − 0.5)
shown[f]  = score[f] ≤ threshold ? 0 : min(1, (score[f] − threshold) / (1 − threshold) × gain)
# 2. a bug shorter than min_duration_s is left alone: drop every run of shown > 0
#    shorter than ceil(min_duration_s × fps) frames (a looping clip: a run across
#    the loop point is one run)
# 3. fade: fadeFrames = round(fade_s × fps);
#    out[f] = max over |d| ≤ fadeFrames of kept[f + d] × (1 − |d| / (fadeFrames + 1))
#    (looping: f + d wraps; otherwise out of range is skipped)
```

**Per frame:**

1. `t` = the playing clip's time; the track clip is the one whose `clip`
   equals the clip's name.
2. For each volume: `i = lerp(out[floor(t·fps)], out[floor(t·fps)+1])`
   (looping clips wrap `t`; held ones clamp). Skip it at `i = 0`.
3. Its centre in the world: **`boneWorld(t) × center`** — exactly where a
   vertex bound 100 % to that bone would be; its radius `radius × radius_scale`.
4. On the surface, at world point `p`:
   `mask = max over volumes of i × (1 − smoothstep(r·(1 − falloff), r, |p − c|))`.
   Where `mask > 0`: the glitch, blended by `mask`. `style`: `pixels` — fine
   squares; `lines` — long horizontal segments, each band slid sideways;
   `mixed` — per band, one or the other. An unknown style: `pixels`.

The look, from `web/src/viewer/glitch.ts` (decision 0033): inside the volume
the surface becomes **the same hologram as the rest of the model, all of it,
failing** — the style's palette and scanlines (§12), the shimmer's own — and
breaks up. Match it as far as the device allows:

```metal
// p: world position, time: seconds; style.* from holo_style (§12), glitch.* from holo_glitch
float gm = glitchMask(p);                          // step 4
if (gm > 0.001) {
  float look  = smoothstep(0.0, 0.35, gm);         // full look from a third of strength
  float tick  = floor(time * flicker_hz);
  float block = max(style.pixel_px, block_px);
  float band  = floor(screenPos.y / (block * 1.5));
  // style: 0 pixels, 1 lines, 2 mixed (per band, flipping every other tick)
  float lines = glitch.style == 2 ? step(0.5, hash(float2(band, floor(tick * 0.5)))) : glitch.style;
  float2 square  = floor(screenPos.xy / block);
  float2 segment = float2(floor(screenPos.x / (block * 18) + hash(float2(band, tick)) * 9), band);
  float2 px = mix(square, segment, lines);
  // see-through: whole scanlines torn out, pixels dropping out
  float dropped = look * max(dropout, 1 - opacity);
  if (rareHash(float2(holoLine(p), tick)) < dropped * 0.45) discard_fragment();
  if (hash(px + tick * 7.3) < dropped * 0.3)               discard_fragment();
  // the hologram, whole: the surface in the palette, its shading kept, scanlines at full depth
  float3 c = holoSurface(surfaceColor, p, 1.0);    // §12
  c *= 0.85 + 0.3 * hash(px * 1.31 + tick);
  c *= 0.8 + 0.4 * hash(float2(tick, 5.1));        // the failing signal flickers as one
  float3 pixel = hash(px * 2.17 + tick * 5.1) < 0.5 ? style.color : style.color2;
  if (hash(px * 0.73 + tick * 2.3) < 0.05 + 0.1 * look) c = mix(c, pixel * (1 + 0.8 * style.glow), 0.8);
  c += holoPalette(p) * fresnel * style.glow * 0.8;  // glows along the silhouette like the rest
  out.color.rgb = mix(shimmeredColor, c, look);    // over the shimmer, if any
}
// optional, vertex stage: horizontal slices jump sideways
// slice = floor(p.y * 60); if (hash(slice, tick) > 0.55) offset.x += (hash(slice + 7, tick) − 0.5) · 2 · jitter_m · (0.5 + strength) · gm
```

**RealityKit:** a `CustomMaterial` surface shader can do the above; the up to
16 spheres go in as a small texture (16 × 2 RGBA float: centre + radius,
intensity) updated per frame, or through `custom.value` if you only ever
draw a few. **Already have a glitch for an object passing through the
model?** Then each volume *is* such an object: an invisible sphere of radius
`r` at the moving centre, strength `i`. That is the quickest path.

Bone names: as in the GLB/FBX. If your engine renames joints (USD paths do
not allow `:`), compare after removing `[ ] . : /` and turning spaces into
`_` on both sides — the service does the same when it binds animations.

---

## 9. The glitch where the model touches the real world (decision 0028)

When the model, placed in AR, meets a real object — walks into a table,
stands in a wall, a person's hand goes through it — glitch **that contact
and a little more**. Nothing about the real object is known in advance, so
this is computed live, each frame, on the device. The service does the part
that can be done in advance: **the model's contact points**.

### What you get

`effects[].contact_points` on the model (`null` until computed):
`{ url, content_hash, size_bytes, point_count }`. `GET url`:

```jsonc
{
  "format": "holo-contact-points", "version": 1, "model_id": "mdl_…",
  "bones": ["mixamorig:Hips", "mixamorig:LeftUpLeg", …],   // "" = the model itself (a static model)
  "points": [ 1, 0.021, -0.113, 0.064,  0.31, -0.12, 0.94,   // bone index, x y z, nx ny nz
              … ]                                            // 7 numbers per point, ~1500 points
}
```

Points are spread over the surface by area, in their bone's space at bind —
the same convention as the glitch volumes: **`world = boneWorld × point`**
(the normal: the rotation part of `boneWorld` × normal). Bone `""`: the
model's own transform. Settings on the effect: `contact` (on/off),
`contact_margin_m`, and `strength` / `radius_scale` / `style` as for the rest.

### Each frame

1. Move the points: `world_i = boneWorld(bone_i) × point_i` — 1500 matrix ×
   point, cheap; you never skin the mesh on the CPU.
2. For each point, the **signed distance** `d_i` to the real world: negative
   inside a real object, positive outside. Pick what the device gives you:
   - **detected planes** (`ARPlaneAnchor`: floor, walls, table tops):
     `d = dot(n_plane, p − p_plane)`, the smallest over nearby planes;
     cheapest, no LiDAR needed;
   - **scene reconstruction mesh** (LiDAR, `ARMeshAnchor`): the nearest
     mesh face within a few cm, `d = dot(n_face, p − q_face)`;
   - **depth map** (`ARFrame.sceneDepth`): project the point to the depth
     image; `d ≈ realDepth(pixel) − pointDepth` (negative when the point is
     behind the real surface, i.e. inside it). Per point, not per pixel: no
     custom depth shader needed.
   - **people** (`ARBodyAnchor` or person segmentation): the same, against
     the person's depth.
3. Turn the points into spheres — `contactSpheres` in `shared/src/contact.ts`:
   ```
   hit_i   = d_i < margin                                   # margin = contact_margin_m
   s_i     = clamp((margin − d_i) / (margin + 0.02), 0, 1)  # deeper → harder
   # greedy, deepest first: a hit joins the first group whose seed is within 6 cm
   center  = mean of the group's points
   radius  = clamp(max distance to center + 0.025, 0.03, 0.12)
   intensity = s of the group's seed;   at most 8 spheres
   ```
4. Draw them exactly like the track's volumes: radius × `radius_scale`,
   shown strength `contactShown(intensity, strength) = min(1, intensity ×
   (0.6 + 0.8 × strength))`, same shader, same `style`. Add them after the
   track's volumes (the viewer keeps up to 8 of 24 slots for them).
5. Optional: smooth a sphere's strength over `fade_s`, so a brush does not
   flicker — the viewer draws contacts as they are, frame by frame.

**Already glitch where a foreign object passes through the model?** Then
step 2–3 replaces your own detection and step 4 your drawing — or keep your
drawing and feed it these spheres.

### Checking your arithmetic

`GET /api/v1/effects/holo_glitch/reference` returns worked examples —
`shownIntensity`, the per-frame `glitchTimeline` (§8), `contactSpheres`,
`contactShown` — with the outputs the service computes. Match them to four
decimals and the phone glitches exactly as the console shows.

---

## 10. The holo rain (decision 0029)

The hologram being rained on, without drawing water: drops cross the model
**top to bottom** in thin columns, a bright head and a fading tail; where
they land on something facing up they splash single pixels; water crawls
down the body after. **You turn it on, by your own signal** (weather, a
scene, a button) and may scale it with that signal, 0..1; the service says
the model may have it and how.

In the catalog: the definition `{ "id": "holo_rain", "trigger": "signal",
"params": { color, color2, column_m, rate_hz, drop_life_s, up_from,
trickle_speed_m_s, trickle_m } }`, and on a model that has it
`effects: [{ "effect_id": "holo_rain", "settings": { "intensity": 0.35,
"speed_m_s": 3, "streak_m": 0.12, "trickle": 0.5, "drop_px": 1 },
"tracks": [], "contact_points": null }]`. Nothing to download — a shader.

**Once, when the settings or your signal change** (`rainLevels` in
`shared/src/effects.ts`):

```
k         = clamp(intensity × signal, 0, 1)          # signal 0 → rain off
falling   = 0.0006 + 0.14 × k²     # share of 4 mm columns with drops: a couple of drops … a downpour
gap       = 1.5 − 1.2 × k          # metres between drops in a column
trickling = trickle × (0.002 + 0.03 × k)
splashing = 0.005 + 0.06 × k
```

**Per fragment** (the reference is `web/src/viewer/glitch.ts`, the rain block):

```metal
// Drops in this point's vertical column: 1 at a head, fading up the tail.
float rainStreak(float3 p, float seed, float cell, float speed, float tail, float gap, float density) {
  float2 column = floor(p.xz / cell);
  if (rareHash(column + seed) > density) return 0;
  float phase = hash(column * 1.91 + seed * 3.7);
  float d = fmod(p.y + time * speed * (0.8 + 0.4 * phase) + phase * gap * 7, gap);  // positive fmod
  if (d > tail) return 0;
  float k = 1 - d / tail;
  return k * k;
}

float3 facet = normalize(cross(dfdx(worldPos), dfdy(worldPos)));
float fall = max(rainStreak(worldPos, 0,  column_m, speed_m_s,        streak_m,        gap,       falling),
                 rainStreak(worldPos, 17, column_m, speed_m_s * 1.35, streak_m * 0.75, gap * 1.3, falling * 0.6));
float run  = rainStreak(worldPos, 41, column_m * 0.75, trickle_speed_m_s, trickle_m, 0.25, trickling)
             * smoothstep(-0.35, 0.2, facet.y);                         // not on what faces down
float up = smoothstep(up_from, 0.75, facet.y), splash = 0;
if (up > 0) {                                                            // pixel splashes, as before
  float2 cell = floor(screenPos.xy / drop_px);
  float t = time * rate_hz + hash(cell * 0.37) * 17, slot = floor(t);
  float age = fract(t) / (rate_hz * drop_life_s);
  if (age < 1 && rareHash(cell + slot * 1.7) < splashing * up) splash = (1 - age) * (1 - age);
}
float wet = max(max(fall, run * 0.85), splash);
if (wet > 0.01) {
  float3 tint = hash(floor(worldPos.xz / column_m) * 0.61) < 0.55 ? color : color2;  // a drop keeps its colour
  float3 drop = mix(tint, float3(1), smoothstep(0.75, 1, wet) * 0.6);               // the head burns white
  if (wet > 0.6 && hash(screenPos.xy + tick * 2.9) < 0.12) discard_fragment();       // torn pixels
  float3 under = out.color.rgb * float3(0.8, 1.0, 1.15);
  out.color.rgb = mix(under, drop * (1.1 + 0.5 * wet), clamp(wet * 1.1, 0.0, 0.95));
}
```

Columns are in the world, so a drop keeps its place on the model as the
camera moves; `hash` and `tick` are the glitch's (§8). **`rareHash` is not
`hash`**: where a chance is tiny (a couple of drops, single glitter
pixels) the sine hash's float precision (steps of ~0.003) makes it tens of
times too likely. Use this one there:

```metal
float rareHash(float2 p) {
  float3 p3 = fract(float3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
``` Positions in metres,
the model at its real size.

---

## 11. The holo shimmer (decision 0030)

The model *is* a hologram — quietly: a faint tint and climbing scanlines, a
glow along the silhouette, a slight flicker, glitter of micro pixels, and
now and then a band of glitch sweeping top to bottom. `"trigger": "always"`:
if the model has it, show it whenever the model is shown.

On the model: `effects: [{ "effect_id": "holo_shimmer", "settings": {
"hologram": 0.3, "rim": 0.4, "flicker": 0.25, "glitter": 0.3,
"glitter_px": 1, "sweep_every_s": 7, "sweep_height_m": 0.08,
"sweep_speed_m_s": 1.2, "sweep_strength": 0.7, "sweep_direction": "down",
"opacity": 1 }, "tracks": [],
"contact_points": null }]`; params on the definition: `scanlines_per_m`,
`scan_speed_m_s`, `glitter_rate_hz`, `glitter_life_s`, and the colours.

**The sweep band, once per frame on the CPU** — `sweepAt` in
`shared/src/effects.ts` (`top`, `bottom`: the model's world height range).
It always crosses the whole model: a slow band delays the next.

```
h         = sweep_height_m;  path = top − bottom + 2h                 # sweep_every_s = 0: never
crossing  = path / sweep_speed_m_s
period    = max(sweep_every_s, crossing × 1.05)
c         = floor(time / period)
start     = c × period + hash(c, 0) × (period − crossing) × 0.9       # hash as the shader's (§8)
travelled = (time − start) × sweep_speed_m_s
band      = travelled outside [0, path] ? none
          : sweep_direction == "up" ? bottom − h + travelled : top + h − travelled
```

**Opacity** — the model see-through **as a whole**: through it you see the
world behind, never its own inside or its other parts (an arm in front of
the torso shows the room, not the torso). Below 1:

1. after everything opaque (the camera feed, other content), draw the
   model's meshes **depth only** (no colour, depth write on, a small polygon
   offset pushing it back);
2. then draw them in colour, blended, with each material's opacity ×
   `opacity`, depth test *less or equal*, so only the nearest surface of the
   model passes.

At 1 draw the materials as they are. RealityKit: a depth-only
`OcclusionMaterial` twin of the model entity, then the see-through
materials; SceneKit/Metal: two passes as above.

In the shader the band joins the glitch's mask (§8), so it glitches with the
glitch's own look and style: `mask = max(mask, sweep_strength × (1 −
smoothstep(0.3 h, 0.5 h, |p.y − band|)))`.

**Per fragment** (the reference is `web/src/viewer/glitch.ts`, the shimmer block):

```metal
float3 n = normalize(cross(dfdx(p), dfdy(p)));
float fresnel = pow(1 - abs(dot(n, normalize(cameraPos - p))), 3);
float3 c = color.rgb;
c = mix(c, c * float3(0.85, 1.05, 1.15) + holo * 0.06, hologram * 0.6);          // tint
float scan = 0.5 + 0.5 * sin((p.y + time * scan_speed_m_s) * scanlines_per_m * 6.2831);
c *= 1 - hologram * 0.18 * (1 - scan);                                            // scanlines
float flutter = hash(float2(floor(time * 24), 3.3));
float dip = step(0.97, hash(float2(floor(time * 6), 9.1)));
c *= 1 - flicker * (0.06 * flutter + 0.25 * dip);                                 // flicker
c += mix(holo, holo2, 0.5 + 0.5 * sin(p.y * 3 + time * 0.7)) * rim * fresnel * 0.7; // rim
float2 cell = floor(screenPos.xy / glitter_px);                                   // glitter
float t = time * glitter_rate_hz + hash(cell * 0.53) * 23, slot = floor(t);
float age = fract(t) / (glitter_rate_hz * glitter_life_s);
// density = glitter == 0 ? 0 : 0.00002 + 0.035 × glitter³  (glitterDensity: single pixels … a dense shimmer)
if (age < 1 && rareHash(cell * 1.3 + slot * 2.1) < density * (0.5 + 1.5 * fresnel)) {
  float pick = hash(cell + slot);
  float3 spark = pick < 0.5 ? float3(1) : (pick < 0.75 ? holo : holo2);
  c = mix(c, spark * 1.5, sin(age * 3.14159) * 0.9);
}
```

---

## 12. One style for all holo effects (decision 0033)

`holo_style` comes in the model's `effects[]` with any effect that is on. It
has no switch of its own: it says how **all** of them look — the glitch over
bugs (§8), the contact (§9), the rain (§10), the shimmer (§11), the wireframe
(§13). Draw them all from it, and they read as one hologram.

```jsonc
{ "effect_id": "holo_style",
  "settings": { "color": "#63e6ff", "color2": "#ff4fd8", "tint": 0.6, "scanlines_per_m": 160,
                "scanline_strength": 0.5, "glow": 0.6, "pixel_px": 2 } }
```

The functions every holo fragment shares (`glitch.ts`, `HOLO`):

```metal
float3 holoPalette(float3 p) { return mix(color, color2, 0.5 + 0.5 * sin(p.y * 3 + time * 0.7)); }
float  holoScan(float3 p)    { return 0.5 + 0.5 * sin((p.y + time * 0.05) * scanlines_per_m * 6.2831); }
float  holoLine(float3 p)    { return floor((p.y + time * 0.05) * scanlines_per_m); }
// the surface as hologram, `amount` of the way; a dark surface is still a hologram, not a shadow
float3 holoSurface(float3 base, float3 p, float amount) {
  float light = dot(base, float3(0.299, 0.587, 0.114));
  float3 holo = holoPalette(p) * (0.45 + 0.9 * light);
  float3 c = mix(base, mix(base, holo, tint), amount);
  return c * (1 - amount * scanline_strength * 0.7 * (1 - holoScan(p)));
}
```

The shimmer is `holoSurface(c, p, hologram × 0.6)` plus its rim, flicker and
glitter; the glitch is `holoSurface(c, p, 1)`, failing, its pixels
`pixel_px` on a side. Glitter keeps its own size (`glitter_px`) and is drawn
like the rain's splashes: a flash `(1 − age)²`, colour `mix(palette colour,
white, 0.6) × (1.1 + 0.5 × flash) × (1 + 0.4 × glow)`, at 5 Hz for 0.18 s. The palette in `holo_glitch`,
`holo_rain` and `holo_shimmer` definitions' `params` is the default only — the
model's `holo_style` wins.

## 13. The holo wireframe (decision 0033)

```jsonc
{ "effect_id": "holo_wireframe",
  "settings": { "opacity": 0.5, "color_mix": 0, "sweep_every_s": 5, "sweep_height_m": 0.15,
                "sweep_speed_m_s": 0.8, "sweep_glow": 0.8, "sweep_direction": "down" } }
```

The polygon edges of the model, in `mix(color, color2, color_mix)`, faint
(`opacity`, modulated by the scanlines), and a band of light passing over
them — **it lights the edges up, it does not glitch**. The band's height this
frame is `sweepAt` of §11 with these settings. Inside a glitch volume the
edges fail with it: drop out where `hash(px + tick) < gm × 0.6`.

```metal
float band  = 1 - smoothstep(h * 0.2, h * 0.5, abs(p.y - bandY));   // h = sweep_height_m
float lit   = band * sweep_glow;
float edge  = 0.15 * opacity * opacity;                             // wireAlpha: at most 0.15, fine at the faint end
float alpha = edge * (0.55 + 0.45 * holoScan(p)) + lit * 0.5;
float3 c    = edgeColor * (1 + lit * (1 + glow)) + lit * 0.35 * glow;
```

How to draw edges cheaply: a second instance of the mesh, on the same
skeleton, drawn as lines (Metal: `.line` fill mode; SceneKit
`fillMode = .lines`; RealityKit: a `LowLevelMesh` of the triangle edges, or a
barycentric shader on the surface), blended, without depth writes, pulled a
hair towards the camera so it wins against its own faces. A dense mesh's
edges merge into a fill: that is why the alpha tops out at 0.15.

---

## 14. Effect presets (decision 0034)

The catalog's top-level `effect_presets` lists the effect presets the
operator put in the app's AR UI, already in UI order: `{ id, name, icon,
version, order, definition }`. A preset is drawn **entirely by the app** from
`definition` — `trigger` (`always` | `place`), `duration_s` (0 — endless),
`loop`, and 1..16 `layers`, each a `type` plus params: number, string, bool,
up to four colour strings, or a curve (`{ramp:[a,b], seconds, delay_s?,
loop?: once|loop|pingpong, ease?: linear|in|out|inout}`, `{pulse:[a,b], hz}`,
`{flicker:[a,b], hz}`). Example: API-GUIDE §6.8.

- **An app that does not draw presets may ignore the field.** It is always
  present (`[]` when none).
- **Skip a layer whose `type` you do not know**, and a param you do not know.
  The service checks the structure only, never the types: new layer kinds
  appear without a contract change.
- `icon` is a key from the app's icon set; fall back to a default for one
  you do not have.
- Cache a parsed preset by `id` + `version`; `version` moves on every edit.

