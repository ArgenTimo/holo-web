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
| **Library** | Two tabs: Models, Animations. Grid with thumbnail, name, rig, status badge (`черновик` / `опубликовано` / `снято`), validation badge, version. Filter by rig and status |
| **Rigs** | List of rigs; create; edit bone list (paste one name per line, or import bone names from an uploaded GLB) |
| **Model detail** | 3D viewer · files with sizes and hashes · metadata · validation issues · rig selector · capabilities · default animation · thumbnail capture · actions: Publish, Unpublish, Replace file, Delete (never-published only) |
| **Animation detail** | Viewer playing the animation on a chosen compatible model (or skeleton only) · clip list · command, category, loop · validation · actions |
| **Upload** | Drag and drop. Choose type (model / animation), optional rig. Shows progress, then routes to the detail screen and shows extraction status |

## 6.2 Viewer

three.js with `GLTFLoader`, orbit controls, neutral environment light, ground
grid with a 10 cm step, and a 1.7 m reference silhouette for scale.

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

## 6.4 Status visibility

A header indicator shows the current `catalog_version` and the `PUBLIC_BASE_URL`
the phone should use, with a copy button. The operator must always be able to
see what the phone will see.

## 6.5 Non-goals

No theming, no multi-language switch, no mobile layout, no roles.
