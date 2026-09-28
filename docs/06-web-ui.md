---
doc_id: web-ui
depends_on: [data-model, assets]
---

# 06 — Web UI

Operator tool. Functional, clear, fast. Not a marketing site. Russian labels.

## 6.0 Four actions (2026-09-22)

The owner asked for «максимально просто и понятно». The main screens now offer
exactly four actions, and everything else is one click further, not gone:

| Action | Where |
|---|---|
| **Загрузить** | Header, and the record's «Загрузить другой файл» fix |
| **Посмотреть модель** | Record screen, first section |
| **Проверить анимацию на модели** | Model screen: pick an animation on the same rig. Animation screen: pick a model |
| **Опубликовать** | Record screen, below the viewer |

- A record's screen and its library card lead with **one status in words**
  (`web/src/lib/human-status.ts`), large, with the fix beside it. No
  validation code, no Blender output, no hash on the main screen — a test
  holds that for every state. «Ждём» appears only while a job is queued or
  running (decision 0020).
- Hidden, not removed: on the record — properties (rig, command, capabilities),
  the validation list with codes, the conversion log, metadata, files and
  hashes, replace / reconvert / rebuild formats, extract clips, delete — under
  «Подробности и дополнительные действия», which the status's fix opens. In the
  library — filters, sort and multi-select under «Фильтры и выбор нескольких».
  In the header — the phone address, catalog version, formats, rigs and
  sign-out under «Телефон и настройки».

The table below is the full inventory; 6.0 is what is visible first.

## 6.1 Screens

| Screen | Contents |
|---|---|
| **Login** | Email and password (Auth emulator) |
| **Library** | Two tabs: Models, Animations. Grid with thumbnail, name, rig, status badge (`черновик` / `опубликовано` / `снято`), **conversion badge** (`в очереди` / `конвертация` / `ошибка`), validation badge, version. Search, filter by rig and status, sort; filters are remembered across reloads. Multi-select for bulk publish and bulk format rebuild |
| **Rigs** | List of rigs with **who uses each one** — models, animations, and how many of them are published; create; edit bone list (paste one name per line, import bone names from a GLB file, or take them from a model already uploaded and converted). Changing a bone list is confirmed, and refused with the list of what it breaks (`04` §4.6) |
| **Model detail** | 3D viewer · source and output files with sizes and hashes · conversion status and Blender log on failure · metadata · validation issues · rig selector · capabilities (checkboxes from the registry, `03` §3.6) · default animation · thumbnail capture · actions: Publish, Unpublish, Replace file, **Извлечь клипы как анимации**, **Перегенерировать выходные форматы**, Delete (never-published only) |
| **Animation detail** | Viewer playing the animation on a chosen compatible model (or skeleton only) · clip list · command, category, loop · validation · actions |
| **Upload** | Drag and drop of any format in `11` §11.2, **several files at once**: a queue with a per-file name, type and progress. One rig for the batch, changeable per record afterwards |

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
2. On click: a modal showing what will change — «версия 2 → 3», and a row per
   file saying `добавится` / `заменится` / `уберётся` / `без изменений` with the
   short hashes, because the hash is the one thing the operator cannot check by
   looking at the model. Ends with «на телефоне появится после следующей
   синхронизации».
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

## 6.4a Keyboard and feedback

The operator works through this tool all afternoon, so it behaves like an
application rather than a page:

- `/` search, `u` upload, `m`/`a` switch tab, `Esc` clear selection, `?` the
  list of keys. In the viewer: `Space` play, `R` reset camera, `F` fullscreen,
  `W` wireframe, `G` the 1.7 m silhouette.
- **Every shortcut is suppressed inside a field.** One that fires while
  somebody is typing a bone name is worse than no shortcut.
- Results appear as toasts in one fixed place, announced to a screen reader.
  Errors stay until dismissed; successes fade.
- Anything that cannot be taken back — publish, unpublish, delete, a rig's bone
  list — goes through a real `<dialog>`, which brings the focus trap, the
  Escape key and the inert background with it.
- The viewer is behind an error boundary: a GLB that three.js chokes on must
  not take the file table and the validation list with it.

## 6.5 Non-goals

No theming, no multi-language switch, no mobile layout, no roles.
