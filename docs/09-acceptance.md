---
doc_id: acceptance
depends_on: [all]
---

# 09 — Acceptance and Tests

## 9.1 End-to-end acceptance — the pre-MVP is done when all of this works

1. `npm run dev` then `npm run seed` on a clean checkout, with prerequisites met.
2. Log in as operator.
3. Create a rig on the Rigs screen. Import its bone names from a GLB rather
   than typing them — fifty-eight names typed by hand is how a rig ends up
   disagreeing with the models that use it.
4. Upload a model `.blend` that has textures. Conversion runs and finishes;
   metadata and validation appear. The source is listed as source and is offered
   nowhere else.
5. The model renders in the viewer **with its textures**, at correct scale
   against the 1.7 m reference.
6. Capture a thumbnail.
7. Upload an animation GLB for the same rig. Play it on the model in the viewer.
8. Upload an animation with a mismatched bone name. It is flagged
   `BONES_MISSING` and cannot be published.
9. Publish the model and the animation. `GET /api/v1/catalog` from **the phone's
   browser** returns both, with URLs on the LAN address.
10. The phone downloads the GLB via the returned URL.
11. Replace the model GLB and publish again: `version` increments,
    `catalog_version` increments, the **old** version's URL still downloads.
12. Repeat the catalog request with the previous `ETag` → `304` before the
    change, `200` after.
13. Unpublish the model: it disappears from the catalog; its files still download.
14. Restart the emulators: all of the above persists.
15. Upload a `.zip` containing an `.fbx` and its textures in a subfolder. It
    converts and renders **with textures** (`11` §11.6).
16. Upload a `.blend` holding a rig and several actions. «Извлечь клипы как
    анимации» lists every action; selecting them creates animation records with
    `command` pre-filled from the clip names, each with its own GLB.
17. *(USDZ is disabled — decision 0022. Steps 17–18 apply only with
    `HOLO_ENABLE_UNVERIFIED_USDZ=1`.)* Set `OUTPUT_FORMATS=glb,usdz` and restart `npm run dev` — both the
    functions and the worker read it at startup. The already-published model shows
    «не хватает формата usdz» and cannot be published. «Перегенерировать
    выходные форматы» produces the USDZ; publishing then succeeds and
    `GET /catalog` lists both formats.
18. `GET /catalog?format=usdz` returns only entries that have a USDZ, with only
    the USDZ in `files`. The `ETag` differs from the unfiltered one, and
    `If-None-Match` with the unfiltered `ETag` returns `200`, not `304`.
19. Upload a `.blend` whose texture path is broken. Validation reports
    `TEXTURES_MISSING` naming the file, and the record cannot be published.

20. Upload an `.obj`, and a `.gltf` on its own. Both are refused before a
    record is created, each with the reason in words (`11` §11.2).
21. `npm run matrix` with the stand's own converter stopped: 53 checks green
    (`11` §11.11).

Steps 15–21 depend on Blender being installed; it is a hard prerequisite, not an
optional one (`08` §8.1).

## 9.2 Automated tests

| Area | Tests |
|---|---|
| Catalog builder | Only published entities; snake_case mapping; `unlocked_by` always present; `.blend` never present; URLs built from `PUBLIC_BASE_URL` |
| Contract | Every catalog response validates against `catalog.schema.json` |
| Metadata extraction | Bone names, clip durations, height, triangle count on in-code fixtures |
| Validation | Each rule in `04` §4.4 fires on a constructed failing fixture and not on a passing one |
| Publish | Immutable paths; version increments only on content change; catalog version bumps; audit written; command uniqueness enforced |
| Stale trigger | Out-of-order extraction does not overwrite newer draft metadata |
| API | `304` on matching ETag; `NOT_FOUND` for drafts; JSON errors only |
| Rig edit | Change breaking a published entity is rejected with the affected list |
| Clip name → command | `Sit_Down` → `sit_down`; a name that cannot be normalised yields empty, never an invalid command (`11` §11.7) |
| Capability registry | An unknown capability is rejected on write; an unknown one in a stored record is still served |
| Conversion queue | A claimed job cannot be claimed twice; an expired lease is retried exactly once; a stale `uploadId` writes nothing |
| Output formats | Publish is refused while a format in `OUTPUT_FORMATS` is missing; narrowing the set deletes nothing |
| Catalog `?format=` | Entries without the format are excluded; `files` carries only it; the `ETag` differs per format; an unknown value is `BAD_REQUEST` |
| Converter (Blender) | Normalisation of each accepted input format produces a canonical GLB with the expected clips, bones and packed textures |
| Converter workspace | The temp directory outlives the work that reads it — `return promise` in a `try/finally` does not |
| Blender scripts | A script that fails writes a result saying so; it never leaves a previous run's result to be read as its own |
| Publish plan | Version increments only on a content change; the catalog counter moves only when the catalog changes; no source is ever copied |
| File endpoint | Only paths a record names are servable, across every published version; a draft path and a traversal are both 404 |

**Every new check must be shown failing once** on a deliberately broken input
before it is accepted. A test that has never been red is unverified.
