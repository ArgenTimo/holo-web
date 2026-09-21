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
| `status`, `version`, `draftFiles`, `publishedFiles`, `publishedSnapshot`, `validation`, `minAppVersion`, timestamps | as in models | `publishedSnapshot` is an `AnimationPublishedSnapshot` |
| `metadata` | AnimationMetadata | Clip names, durations, bone names |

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
  glb?: FileRef;         // runtime file — required to publish
  usdz?: FileRef;        // optional runtime file
  blend?: FileRef;       // optional source archive — never served to the app
  thumbnail?: FileRef;   // PNG — required to publish a model
};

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
  `publishedFiles` and `publishedSnapshot`, increments `version` if any content hash differs from the
  previous published set, sets `status = published`, bumps `meta/catalog.version`,
  writes an audit record — all in one logical operation. Storage copy happens
  first; the Firestore transaction commits only after the copies succeed.
- **Unpublish** removes the entity from the catalog and bumps the catalog version.
  Published files are **not** deleted — a phone mid-download must not break.
- **Delete** is allowed only for entities that were never published.

## 3.4 Storage layout

```
drafts/models/{modelId}/{uploadId}/{model.glb | source.blend | model.usdz | thumbnail.png}
drafts/animations/{animationId}/{uploadId}/{animation.glb | source.blend}
published/models/{modelId}/v{version}/{model.glb | model.usdz | thumbnail.png}
published/animations/{animationId}/v{version}/{animation.glb}
```

`uploadId` separates successive draft uploads so a stale trigger cannot
overwrite newer metadata: the trigger writes only if the upload is still the
current one referenced by the draft record.

`.blend` is **never** copied to `published/`.

## 3.5 Invariants

1. A published path is never overwritten and never deleted.
2. `meta/catalog.version` changes if and only if the published catalog changes.
3. No two published animations on the same rig share a `command`.
4. Every published model has a GLB and a thumbnail; every published animation
   has a GLB.
5. Every `contentHash` was computed by the server from the stored bytes.
