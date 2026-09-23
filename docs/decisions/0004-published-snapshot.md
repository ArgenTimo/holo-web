# 0004 — A published entity carries a snapshot, not just its files

**Stage:** S1 · **Status:** accepted · **Reversible:** yes, with a data migration

## Decision

`models/{id}` and `animations/{id}` get one field beyond the list in `03` §3.1:

```ts
publishedSnapshot: ModelPublishedSnapshot | null      // models
publishedSnapshot: AnimationPublishedSnapshot | null  // animations
```

It holds the catalog-visible fields as they were at publish time — name, rig,
capabilities, min app version, tags, default animation, category, loop, command,
and the extracted metadata describing the published bytes. Files stay in
`publishedFiles`, where `03` §3.1 puts them.

The catalog builder reads a published entry only from `publishedSnapshot` and
`publishedFiles`. It never reads a draft field.

**This does not change the API contract.** `05` §5.2 is untouched; the wire
shape is identical.

## Why

`03` §3.3 states: *"Editing a published entity edits its draft only. The phone
keeps receiving the published snapshot until the operator publishes again."* The
glossary in `00` says the same: a published entity is *"an immutable, versioned
snapshot visible through the API."*

Snapshotting only the files does not make that true. With the field list of `03`
§3.1 taken literally, renaming a draft, retagging it, or reassigning its rig
would change the catalog immediately, with no publish and no
`catalog_version` bump — which also violates `03` §3.5 invariant 2
(*"`meta/catalog.version` changes if and only if the published catalog
changes"*).

The metadata case is the sharpest: `03` §3.1 says `metadata` is extracted from
the *draft* GLB. Replacing a draft GLB without publishing would have the catalog
advertise the new file's clip durations and height against the old published
bytes. The phone would download one file and be told about another.

## Alternatives rejected

- **Serve live fields and accept the drift.** Contradicts `03` §3.3 outright.
- **Forbid editing a published entity's draft.** Contradicts `03` §3.3, which
  exists precisely to allow it.
- **Move all published state into one object and drop `publishedFiles`.** Would
  contradict `03` §3.1 and §3.3, both of which name that field.

## Reversing it

Delete the field and have the builder read live fields. Every published document
would need rewriting, and `03` §3.3 would have to be rewritten first.

## Documentation

`docs/03-data-model.md` §3.1 and §3.2 updated to list the field and its type.
