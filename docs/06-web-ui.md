---
doc_id: web-ui
depends_on: [data-model, assets]
---

# 06 — Web UI

Operator tool. Functional, clear, fast. Not a marketing site. Russian labels.

## 6.1 Screens

| Screen | Contents |
|---|---|
| **Login** | Email and password (Auth emulator) |
| **Library** | Two tabs: Models, Animations. Grid with thumbnail, name, rig, status badge (`черновик` / `опубликовано` / `снято`), **conversion badge** (`в очереди` / `конвертация` / `ошибка`), validation badge, version. Filter by rig and status |
| **Rigs** | List of rigs; create; edit bone list (paste one name per line, or import bone names from an uploaded GLB) |
| **Model detail** | 3D viewer · source and output files with sizes and hashes · conversion status and Blender log on failure · metadata · validation issues · rig selector · capabilities (checkboxes from the registry, `03` §3.6) · default animation · thumbnail capture · actions: Publish, Unpublish, Replace file, **Извлечь клипы как анимации**, **Перегенерировать выходные форматы**, Delete (never-published only) |
| **Animation detail** | Viewer playing the animation on a chosen compatible model (or skeleton only) · clip list · command, category, loop · validation · actions |
| **Upload** | Drag and drop of any format in `11` §11.2. Choose type (model / animation), optional rig. Shows upload progress, then routes to the detail screen and shows conversion and extraction status live |

## 6.2 Viewer

three.js with `GLTFLoader`, orbit controls, neutral environment light, ground
grid with a 10 cm step, and a 1.7 m reference silhouette for scale.

**The viewer always loads the canonical GLB** (`11` §11.8), never an output and
never the source. USDZ is not rendered in the browser; it is listed with its
size, its hash and the label «не проверено на устройстве».

- Model mode: show the model; list embedded clips if any.
- Animation mode: load the animation GLB, take its clips, apply them through
  `AnimationMixer` to a chosen model with the same rig. Tracks bind by node name.
  If no compatible model exists, show a `SkeletonHelper`.
- Play, pause, scrub, loop toggle, speed 0.25×–2×.
- Show a visible warning when a clip plays but moves nothing — the symptom of
  bone-name mismatch.

## 6.3 Publish flow

1. Button disabled with a tooltip listing unmet requirements (`04` §4.5).
2. On click: confirmation showing what will change — «версия 2 → 3», files that
   changed by hash, «на телефоне появится после следующей синхронизации».
3. Calls the `publish` callable. On success shows the new version and the
   catalog version.
4. Unpublish: confirmation stating that phones will hide the entry on next sync.

## 6.3a Conversion and clip extraction

- While a job is queued or running, the detail screen shows its status and
  polls. On `failed` it shows the error code and the tail of the Blender log,
  with a retry action.
- **«Извлечь клипы как анимации»** lists the clips of the model's canonical GLB
  with a checkbox each and a pre-filled `command` per clip (`11` §11.7), which
  the operator can edit before confirming. Creating them queues one
  `extract_clip` job per selected clip.
- **«Перегенерировать выходные форматы»** is offered on the record and on the
  library screen for everything at once. A record missing a format required by
  `OUTPUT_FORMATS` shows «не хватает формата usdz» and cannot be published until
  it is regenerated.

## 6.4 Status visibility

A header indicator shows the current `catalog_version`, the `PUBLIC_BASE_URL`
the phone should use with a copy button, the active `OUTPUT_FORMATS`, and the
number of conversion jobs queued, running or failed. The operator must always be
able to see what the phone will see, and whether anything is still being
converted.

## 6.5 Non-goals

No theming, no multi-language switch, no mobile layout, no roles.
