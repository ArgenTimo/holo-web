---
doc_id: data-model
depends_on: [architecture]
---

# 03 — Data Model

## 3.1 Collections

### `rigs/{rigId}`

| Field | Type | Notes |
|---|---|---|
| `name` | string | Human label |
| `description` | string | |
| `boneNames` | string[] | Canonical ordered list. Compatibility is judged against this |
| `rootBone` | string | |
| `status` | `active` \| `deprecated` | Deprecated rigs keep working for already published content |
| `createdAt`, `updatedAt` | timestamp | |

A rig is never deleted once any published entity references it.

### `models/{modelId}`

| Field | Type | Notes |
|---|---|---|
| `name` | string | |
| `kind` | `character` | Only value in pre-MVP. Field exists for extension |
| `rigId` | string | Required before publish |
| `status` | `draft` \| `published` \| `unpublished` | See 3.3 |
| `version` | int | Increments on each publish that changes content. Starts at 0 (never published) |
| `draftFiles` | FileSet | Current working files |
| `publishedFiles` | FileSet \| null | Snapshot of the last published version |
| `publishedSnapshot` | ModelPublishedSnapshot \| null | The rest of what the phone is served, frozen at publish time. See §3.2 and `decisions/0004` |
| `publishedVersions` | map v{n} → FileSet | Every version ever published. `00` rule 2: a URL once issued keeps working, and the API serves a file only when a record names it. Nothing is removed |
| `metadata` | ModelMetadata | Extracted server-side from the draft GLB |
| `validation` | Validation | See `04` |
| `capabilities` | string[] | Default `["pose.library"]` |
| `minAppVersion` | string (semver) | Default `"0.0.0"` |
| `defaultAnimationId` | string \| null | Idle to play on placement |
| `tags` | string[] | |
| `createdAt`, `updatedAt`, `publishedAt` | timestamp | |

### `animations/{animationId}`

| Field | Type | Notes |
|---|---|---|
| `name` | string | Human label, e.g. «Сядь» |
| `command` | string | Stable key, `^[a-z][a-z0-9_]{1,40}$`. What the app maps to UI |
| `rigId` | string | Required before publish |
| `category` | `idle` \| `locomotion` \| `pose` \| `gesture` \| `interaction` | |
| `loop` | bool | |
| `status`, `version`, `draftFiles`, `publishedFiles`, `publishedSnapshot`, `publishedVersions`, `validation`, `minAppVersion`, timestamps | as in models | `publishedSnapshot` is an `AnimationPublishedSnapshot` |
| `metadata` | AnimationMetadata | Clip names, durations, bone names |
| `sourceModelId`, `sourceClipName` | string \| null | The model and embedded clip this animation was extracted from (`11` §11.7); `null` for an animation uploaded as its own file |

### `conversionJobs/{jobId}`

The queue the converter worker takes work from. Fields and rules are specified
in `11` §11.5 — `entityType`, `entityId`, `uploadId`, `mode`, `sourcePath`,
`sourceFormat`, `targetFormats`, `clipName`, `status`, `attempt`, `workerId`,
`leaseExpiresAt`, `blenderVersion`, `log`, `error` and timestamps.

The operator console reads jobs, to show their state and log (`06` §6.4);
only the functions and the worker write them (`firestore.rules`).

A job is claimed in a transaction (`queued → running` plus a lease), so two
workers cannot take the same one. A worker writes nothing back when `uploadId`
is no longer the draft's `currentUploadId`.

### `meta/converter`

Written by the converter worker every 10 s (`shared/src/converter-status.ts`),
read by the console's header. Server-written only, like all of `meta`.

| Field | Type | Notes |
|---|---|---|
| `workerId`, `blenderVersion`, `outputFormats` | | What is running |
| `startedAt`, `heartbeatAt` | timestamp | No heartbeat for 45 s → the header says the converter is not running |
| `staleReason` | string \| null | Set when the worker's code changed on disk after it started; it then takes no jobs (`11` §11.5) |

### `effectPresets/{presetId}`

Decision 0034. Written by the callables `saveEffectPreset`,
`deleteEffectPreset` and `setEffectPresetsUi` only (rules: read if signed in,
write never).

| Field | Type | Notes |
|---|---|---|
| `name` | string | 1..60 chars, trimmed |
| `icon` | string | `/^[a-z0-9_-]{1,32}$/`; a key of the app's icon set, not interpreted here |
| `version` | int | 1 on create, +1 on every save of name, icon or definition |
| `inUi` | bool | In the app's AR UI, and so in the catalog's `effect_presets` |
| `order` | int | Position in that UI |
| `definition` | map | Stored as the wire has it (snake_case): `trigger`, `duration_s`, `loop`, `layers`. Checked for structure only (`shared/src/effect-presets.ts`) |
| `createdAt`, `updatedAt` | timestamp | |
| `createdBy`, `updatedBy` | string | Auth uid |

Id: `fxp_` + ULID. A save of a preset with `inUi`, a delete of one, and a
change of which presets are in the UI or of their order bump
`meta/catalog.version` in the same transaction.

### `animationReviews/{modelId}__{animationId}`

The operator's verdict on one animation for one model (decision 0026): `modelId`, `animationId`, `verdict`
(`approved` \| `rejected` \| `null` once withdrawn), the rigs when judged (`modelRigId`, `animationRigId`,
`retargeted`), `reviewedAt`. Written by the `reviewAnimation` callable only; the catalog lists for a model only the
animations approved for it. Type: `AnimationReviewDoc` (`shared/src/animation-review.ts`).

### `effectTracks/{id}` and `contactPoints/{modelId}`

Computed by the converter only (decisions 0027, 0028): where the glitch goes for a model × animation (`track`, JSON)
and the model's contact points (`points`, JSON), each with the canonical GLB hashes it was computed from and an
`algorithm` number. Served by `/effect-tracks/…` and `/contact-points/…` only while the catalog lists them. Types:
`EffectTrackDoc`, `ContactPointsDoc` (`shared/src/effects.ts`).

### `meta/catalog`

| Field | Type | Notes |
|---|---|---|
| `version` | int | Incremented in the same transaction as any publish, unpublish or published-content update |
| `updatedAt` | timestamp | |

This counter is the catalog `ETag`. It is the only way the app learns that
anything changed.

### `audit/{autoId}`

`action`, `entityType`, `entityId`, `version`, `actorUid`, `at`. Written on
publish and unpublish. Cheap, and the only record of what the phone was served
when.

## 3.2 Shared value types

```ts
type FileRef = {
  path: string;          // Storage path
  sizeBytes: number;
  contentHash: string;   // "sha256:<hex>", computed server-side
  uploadedAt: Timestamp;
};

type FileSet = {
  source?: FileRef;      // as uploaded, any accepted format. NEVER published, never served
  canonical?: FileRef;   // the normalised GLB everything derives from (11 §11.3)
  outputs: Partial<Record<'glb' | 'usdz' | 'fbx' | 'obj', FileRef>>;  // one per OUTPUT_FORMAT that applies to the kind (no obj for animations)
  thumbnail?: FileRef;   // PNG — required to publish a model
};

// `canonical` and `outputs.glb` are the SAME file when `glb` is an output — one
// path, one hash, two roles. Only `outputs` reaches the API (05 §5.2).


type ModelMetadata = {
  triangleCount: number;
  boneNames: string[];
  clipNames: string[];   // animations embedded in the model GLB, if any
  heightM: number;       // bounding box height in metres
  textureMaxSize: number | null;
};

type AnimationMetadata = {
  clips: { name: string; durationS: number }[];
  boneNames: string[];   // bones targeted by the tracks
};

type Validation = {
  status: 'ok' | 'warn' | 'error' | 'pending';
  issues: { code: string; severity: 'warn' | 'error'; message: string }[];
  checkedAt: Timestamp;
};

// What the phone is served, frozen at publish time. Files stay in
// `publishedFiles`; everything else the catalog shows lives here, so that
// editing a draft cannot change the published catalog (§3.3).
type ModelPublishedSnapshot = {
  name: string;
  kind: 'character';
  rigId: string;
  capabilities: string[];
  minAppVersion: string;
  defaultAnimationId: string | null;
  tags: string[];
  metadata: ModelMetadata;      // describes the published bytes, not the draft
};

type AnimationPublishedSnapshot = {
  name: string;
  command: string;
  rigId: string;
  category: 'idle' | 'locomotion' | 'pose' | 'gesture' | 'interaction';
  loop: boolean;
  minAppVersion: string;
  metadata: AnimationMetadata;
};
```

## 3.3 Lifecycle

```
            upload/edit                publish                 unpublish
 (new) ───────────────► draft ─────────────────► published ───────────────► unpublished
                          ▲                          │                          │
                          │     edit draft files     │        publish           │
                          └──────────────────────────┴──────────────────────────┘
```

- **Editing a published entity edits its draft only.** The phone keeps receiving
  the published snapshot until the operator publishes again. This is why the
  snapshot covers more than the files: renaming a draft or reassigning its rig
  must not change the catalog, and must not bump `meta/catalog.version`.
- **Publish** is allowed only when validation is not `error` and all required
  files are present (see `04` §4.5).
- **Publish copies** draft files into `published/.../v{n}/`, sets
  `publishedFiles`, `publishedSnapshot` and the `publishedVersions` entry for
  the new version, increments `version` if any content hash differs from the
  previous published set, sets `status = published`, bumps `meta/catalog.version`,
  writes an audit record — all in one logical operation. Storage copy happens
  first; the Firestore transaction commits only after the copies succeed.
- **Unpublish** removes the entity from the catalog and bumps the catalog version.
  Published files are **not** deleted — a phone mid-download must not break.
- **Delete** is allowed only for entities that were never published.

## 3.4 Storage layout

```
drafts/models/{modelId}/{uploadId}/source.{blend|fbx|glb|usdz|zip}
drafts/models/{modelId}/{uploadId}/{model.glb | model.usdz | model.fbx | model.obj.zip | thumbnail.png}
drafts/animations/{animationId}/{uploadId}/source.{…}
drafts/animations/{animationId}/{uploadId}/{animation.glb | animation.usdz | animation.fbx}
published/models/{modelId}/v{version}/{model.glb | model.usdz | model.fbx | model.obj.zip | thumbnail.png}
published/animations/{animationId}/v{version}/{animation.glb | animation.usdz | animation.fbx}
```

`model.glb` and `animation.glb` are produced by the converter, not uploaded:
they are the canonical GLB (`11` §11.3), and also the `glb` output when `glb` is
in `OUTPUT_FORMATS`.

`uploadId` separates successive draft uploads so a stale trigger cannot
overwrite newer metadata: the trigger writes only if the upload is still the
current one referenced by the draft record.

**No source file is ever copied to `published/`**, whatever its format. `00`
rule 1 said this of `.blend`; with arbitrary inputs it generalises to all of
them, which is simpler and strictly safer.

## 3.5 Invariants

1. A published path is never overwritten and never deleted.
2. `meta/catalog.version` changes if and only if the published catalog changes.
3. No two published animations on the same rig share a `command`.
4. Every published model has a thumbnail; every published entity has a file for
   every format in `OUTPUT_FORMATS` at the moment it was published (`11` §11.4).
   Every published entity has a canonical GLB.
5. Every `contentHash` was computed by the server from the stored bytes.

## 3.6 Capability registry

`capabilities` is a **closed registry**, not a free-text array. It lives in
`shared/` as data, so the server, the web UI and the schema all read one list.

```ts
type CapabilityKind = 'behavioral' | 'descriptive';

type CapabilityDef = {
  id: string;
  description: string;
  kind: CapabilityKind;
  since: string;        // app version that introduced it, semver
  deprecated?: boolean;
};
```

| Capability | Kind | Meaning |
|---|---|---|
| `pose.library` | behavioral | Accepts animations and poses from the shared library for its rig. The default |
| `face.blink_texture` | descriptive | Blinking driven by a texture |
| `garment.baked_sets` | descriptive | Clothing variants are separate baked models, not modular parts |

Names match the registry of the main application. Nothing else from that
registry is added here until something actually carries it.

**Different rules at each end, deliberately:**

- **On write, the server rejects an unknown id.** A typo in a capability is a
  silent behaviour difference on the device; it must fail where it is typed.
- **On read, the app ignores an unknown id** (`05` §5.2). An app that refused to
  parse a capability added after it shipped would break on every additive
  change.

Adding a capability is a non-breaking change. **Removing one is forbidden** — it
is marked `deprecated` instead, because a published entry may already carry it.

The web UI renders checkboxes from this registry, never a text field.
