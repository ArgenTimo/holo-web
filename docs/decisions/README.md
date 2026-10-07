# Decisions

One file per decision that the specification left open. Each records what was
decided, why, and what would have to change to reverse it.

Anything that contradicts `docs/00-index.md` or changes the contract in
`docs/05-api.md` is not decided here — it is asked.

| # | Decision | Stage |
|---|---|---|
| [0001](0001-workspace-layout.md) | npm workspaces and package names | S0 |
| [0002](0002-dev-server-and-hosting.md) | Vite dev server alongside the Hosting emulator | S0 |
| [0003](0003-dependency-versions.md) | Dependency versions pinned to what Node 20 supports | S0 |
| [0004](0004-published-snapshot.md) | A published entity carries a snapshot, not just its files | S1 |
| [0005](0005-api-response-envelopes.md) | Response shape of the endpoints `05` leaves open | S1 |
| [0006](0006-file-url-strategy-keying.md) | `FileUrlStrategy` is keyed on the Storage path | S1 |
| [0007](0007-catalog-builder-contract.md) | Ordering, timestamp precision and dropped entries | S1 |
| [0008](0008-test-tooling-and-red-proof.md) | Vitest, Ajv, and the mutation harness that proves tests can fail | S1 |
| [0009](0009-api-skeleton.md) | API mount points, CORS and the error envelope | S0 |
| [0010](0010-converter-worker-and-queue.md) | The converter is a worker on a Firestore queue | S3.5 |
| [0011](0011-canonical-glb-and-source.md) | One canonical GLB; the source is never published | S3.5 |
| [0012](0012-stage-numbering-and-etag-format.md) | Stage S3.5, and the format in the catalog `ETag` | S3.5 |
| [0013](0013-shared-dual-build.md) | `shared` is built twice, and ids use Web Crypto | S2 |
| [0014](0014-rules-tests-own-project.md) | Rules tests run against their own project id | S2 |
| [0015](0015-bone-rule-direction.md) | Which way the bone rules point — **please confirm** | S3 |
| [0016](0016-esm-output-needs-extensions.md) | The ESM build rewrites its own import specifiers | S3 |
| [0017](0017-converter-code-split.md) | Where the pipeline's code lives | S3.5 |
| [0018](0018-red-proof-hardening.md) | red-proof survives being killed, and runs only what it must | S3.5 |
| [0019](0019-published-versions-map.md) | Every published version stays servable | S5 |
| [0020](0020-honest-statuses.md) | No status claims something that is not true | night T1 |
| [0021](0021-detached-meshes.md) | What is not part of the character is dropped, in every format | night T3 |
| [0022](0022-usdz-disabled.md) | USDZ is off: not verified on a device — *superseded by 0023* | night T5 |
| [0023](0023-four-delivery-formats.md) | Four delivery formats: glb, usdz, fbx, obj (obj for models only) | 2026-09-28 |
| [0024](0024-static-models-and-asset-packs.md) | Static models, asset packs, standard skeletons, sizes fixed by the converter | 2026-09-28 |
| [0025](0025-second-batch.md) | Hidden rigs kept, alpha from colour cut, missing aux maps warned, basic rig for static models, failures page, favourites | 2026-09-28 |
| [0026](0026-animation-approval.md) | An animation approved (or rejected) for a model; `approved_animations`, `/animations?model_id=` | 2026-09-28 |
| [0027](0027-effects-holo-glitch.md) | Effects; a holo glitch where an animation breaks the model — the service finds the places, the app draws spheres | 2026-09-28 |
| [0028](0028-contact-glitch.md) | The glitch where the model touches the real world: contact points precomputed, contact computed live | 2026-09-29 |
| [0029](0029-holo-rain.md) | The holo rain: micro glitches on what faces up, turned on by the app's signal | 2026-09-29 |
| [0030](0030-holo-shimmer.md) | The holo shimmer: a quiet hologram, glitter, a glitch band sweeping down — always on when enabled | 2026-09-29 |
| [0031](0031-effects-contract-with-the-app.md) | The effects contract with the app: `computed_by` / `customizable`, only verified animations, the ETag's shape revision | 2026-09-29 |
| [0032](0032-duplicates-by-full-hash.md) | Duplicates by full hash: checked at upload, at the trigger, at clip extraction; `npm run dedup` merges what exists | 2026-10-02 |
| [0033](0033-one-hologram-style-and-wireframe.md) | One hologram style (`holo_style`) for every effect; the bug glitch redone as that hologram failing; the holo wireframe | 2026-10-03 |
| [0034](0034-effect-presets.md) | Effect presets from the effects studio stored here; those in the AR UI served as `effect_presets` (amends 0031) | 2026-10-07 |
