# Night log — branch `night/2026-09-22`

## Iteration 1 — T0 preflight

- Branch `night/2026-09-22` created from `main` at `8e5b4f4`.
- `docs/STATUS.md` committed as `ea61e27`.
- Toolchain: Node 20.20.2 · OpenJDK 21.0.12 · Firebase CLI 15.30.2 · Blender 5.2.2 LTS.
- Emulators were already running (owner's `npm run dev`, pid 603500); left
  untouched — their state is the owner's data. Converter worker was **not**
  running.
- `npm run doctor`: all ok, one warning — catalog empty.
- `GET http://127.0.0.1:5000/api/v1/health` → `{"ok":true,"catalog_version":3}`;
  doctor also confirmed it over `PUBLIC_BASE_URL` (LAN address).
- `npm test`: 409 passed, 4 skipped, 66 s.
- `npm run red-proof`: **72 of 72 mutations shown red**, exit 0
  (log kept locally in `.night/redproof-t0.log`, not committed).
- Observations for later tasks:
  - `storage.rules` still accepts `source.obj`/`source.gltf`; tightening it
    would refuse the bytes *after* the web client has already created the
    draft record (the record is written first, `web/src/lib/upload.ts`), which
    would itself leave a lying "pending" draft. Rejection therefore belongs in
    the browser before `setDoc`, with the storage trigger as the server-side
    backstop.
  - The viewer placeholder says «Ждём конвертацию» whenever a source exists and
    no canonical GLB does — including after a failed job.

T0 → done.

## Iteration 1 (cont.) — T1 status honesty → done (`0fc35a3`)

- Final job failure → `validation.status=error` with the job's code/message,
  written in the job's own transaction; retry keeps `pending`; superseded
  upload untouched; earlier issues kept. Same on lease-expiry failure.
- `.obj` / bare `.gltf` refused in the browser before `setDoc` and again in
  the trigger; `.obj` inside `.zip` refused by the converter
  (`SOURCE_FORMAT_UNSUPPORTED`, «нужна модель со скелетом»).
- "pending" audit: set at draft creation (true: upload coming), on intake of a
  source (true: job queued), on extract-clip record creation (true: job
  queued). Now false cases fixed: final job failure; draft whose upload never
  finished (label «файл не загружен»); viewer placeholder after failure.
  Remaining honest-but-unhelpful case: worker not running → stays pending
  (true, something *is* waiting). Surfaced for T6.
- `storage.rules` deliberately left accepting obj/gltf — see decision 0020.
- Tests: 429 passed, 4 skipped. red-proof: 10 new mutations, 10 red.

## Iteration 1 (cont.) — T2 FBX defects → done (`1f81f1f`)

- Reproduced all three with a generated FBX before fixing: `Head_end`;
  `Rig|Rig|Idle_Breathe`; texture lost when the zip has `model/x.fbx` +
  `textures/skin.png` (importer searches only below the FBX's folder).
  A texture in a *subfolder of the FBX's folder* was found even before.
- Fixes in `normalize.py`/`_common.py`: drop weightless childless `*_end`
  bones and childless empties; rename actions to last `|` segment in the file
  (wire and GLB stay equal — renaming only on the wire would have broken the
  phone's clip lookup); relink unresolved images by basename across the
  unpacked archive (unique match only).
- red-proof found a hole in my own test: the weighted `Tail_end` fixture was
  an FBX, whose export adds `Tail_end_end`, so the child rule kept the bone
  and the weight rule was untested. Rebuilt as a `.blend`; now red.
- Existing records converted before this keep their old names/bones until
  «Перегенерировать» with reconvert (`npm run regenerate`). Not run on the
  owner's data.
- 5 new mutations, 5 red (9.5 min — each runs the Blender suite).

## Iteration 1 (cont.) — T3 hidden geometry → done (`1d75ad3`)

- Measured: default exports of a .blend with a hidden high-poly deliver it
  visible in .glb, .fbx and .usdz (960 tris each). USD also turns a
  bone-parented mesh into a plain child of the rig's root.
- Rule: in a model with a skinned mesh, drop meshes neither skinned nor in the
  skinned armature's hierarchy (decision 0021). Same character → 74 triangles
  from .blend/.glb/.fbx/.usdz.
- Cost recorded in 0021: an unparented static accessory is dropped (and listed).
- Converter suite: 99 passed, 2 skipped. 2 mutations, both red.
