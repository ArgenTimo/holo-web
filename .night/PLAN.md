# Night plan — branch `night/2026-09-22`

Statuses: `todo` · `in_progress` · `done` · `blocked (reason)`.
The first `todo`/`in_progress` task is the next one to take.

| Task | Status | Notes |
|---|---|---|
| T0 Preflight | done | branch, STATUS.md commit, toolchain, emulators, health, tests, red-proof |
| T1 Status honesty | done | conversion failure → validation.error; intake rejects .obj / bare .gltf; audit every "pending" |
| T2 FBX defects | done | drop `*_end`/leaf empties; clip names last `\|` segment; textures from .zip, TEXTURES_NONE |
| T3 Hidden geometry for all sources | done | strip hidden in canonical-GLB normalisation |
| T4 Format matrix as a test | done | fixture per format, live service, textures/rig/clips/tris |
| T5 Local stand safety | done | UI on 127.0.0.1; periodic export; OUTPUT_FORMATS mismatch → fail |
| T6 UI simplification | in_progress | four actions; human-language errors |
| T7 CI | todo | `ci/github-workflow.yml` (never `.github/`) |
| T8 Docs + MORNING-REPORT | todo | then `.night/DONE` |

## Pre-decided (from the run brief)
- Models and animations are separate entities; the phone applies one to the other.
- `OUTPUT_FORMATS=glb`; USDZ code stays behind a flag, "not verified on device, disabled".
- `.obj` rejected at intake: "needs a rigged model". Bare `.gltf` rejected: "upload a .zip with the .bin and textures".
- A failed conversion job sets `validation.status = error`.

## Hard limits (short)
Night branch only · 05-api contract unbreakable (additions OK) · keep `unlocked_by`,
`capabilities`, `min_app_version` · no localhost in API · no `.blend` in API ·
no invented data · every new check shown red once (red-proof) · add explicit
paths only · never write `.github/**`.
