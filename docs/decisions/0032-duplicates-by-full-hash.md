# 0032 — Duplicates, by full hash

**Stage:** 2026-10-02 · **Status:** accepted (the owner's request) ·
**Reversible:** yes — a check at upload and at extraction; the merge of
existing copies is backed up

## The request

Hash models, animations and the animations inside models, so duplicates are
not uploaded; go through what is there and remove the duplicates — by the
full hash, nothing looser.

## What was there

31 models and 364 animations; 2 models and 96 animations were copies. Two
models were the same file uploaded twice. The animations were nearly all
clips: two models carrying the same clips gave each its own copy — and the
converter's extraction (skeleton and clip, no mesh) makes them byte-identical.

## The decision

A duplicate is the same bytes, SHA-256 over all of them (`shared/src/dedup.ts`):

- **An upload**: the source file's hash plus which asset of it the record is
  (`archiveEntry`). An archive of several models is one file behind several
  records on purpose; those are not copies of one another.
- **A clip inside a model**: its content hash (`workers/converter/src/clip-hash.ts`)
  — SHA-256 over every byte of the clip's animation data, channel by channel:
  target bone, property, interpolation, keyframe times and values. The clip's
  name is left out («mixamo.com» in one file is «Idle» in another). It is
  taken from the normalised file the clip sits in — the model's canonical GLB
  for an embedded clip, the animation's own for an upload — because
  extraction re-bakes the keys and its output does not hash the same. Stored
  as `clipHash`. The extracted clip's GLB is compared too, as a fallback.

Where it is checked:

1. **The upload page** hashes the file in the browser and looks the hash up
   before sending: «Этот файл уже загружен: …» with a link, and the file is
   not sent. Two identical files in one batch: the second is marked. Assets
   of an archive already in the library are unticked.
2. **The storage trigger** checks again (the browser may not be able to hash
   outside a secure context, or two copies may race): a duplicate is
   recorded with `validation.error` `DUPLICATE` and `duplicateOf`, and is not
   converted.
3. **The converter**, converting a model, hashes each clip before anything
   is extracted: a clip the library has gets no record and no Blender run —
   the existing animation is linked to the model. An uploaded animation whose
   clip is already there is marked `DUPLICATE`. After extraction, a clip
   whose GLB is another record's, byte for byte, is not kept as a second
   record either. The existing
   animation gets the model in `alsoInModelIds`; the model's «родные» list
   shows it. Only a record this extraction just created is merged away — one
   that existed may carry the operator's verdicts.

**After every job, and once a minute when idle, the converter merges full
duplicates itself** (`workers/converter/src/dedup-merge.ts`, the owner,
2026-10-02): the same plan and merge as `npm run dedup`, unattended. More
than 20 copies at once is not routine — a bug, or a mass re-upload — and is
logged and left to a person.

**`npm run dedup`** merges the copies that exist: a plan by default, `--apply`
to do it. In each group the record that stays is the published one, then the
one with verdicts, favourite, thumbnail, then the oldest; the others, if never
published, go, and their links move to it: verdicts, the models a clip
belongs to, default animations, favourites. A copy that was ever published is
kept and reported — published ids are never removed (00 rule 2). Emulators
only.

Deleting a model no longer takes a clip another model still carries: the clip
passes to that model.

## What we did not do

- **Near-duplicates** — the same model re-exported, a clip with one key
  moved. Bytes or nothing: anything looser would merge things the operator
  meant to keep apart.
- **Delete files in Storage** for removed copies: drafts' files are left
  alone, as `deleteEntity` leaves them.

## Consequences

- On 2026-10-02 the stand went from 31 models and 364 animations to 29 and
  264 after a backup (`.emulator-backups/before-dedup-*`).
- Verdicts and effect tracks of records deleted before this decision were
  never cleaned up by `deleteEntity` and remain, pointing at nothing.
