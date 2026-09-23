# 0007 — Ordering, timestamp precision and dropped entries

**Stage:** S1 · **Status:** accepted · **Reversible:** yes

## Decisions

### Entries are ordered by `id`, ascending

`05` says nothing about order. Sorting by id makes two builds of the same data
byte-identical, which is what lets the tests compare whole responses. The phone
must not depend on order; `05` §5.5 gives it no reason to.

### Timestamps are second-precision ISO-8601 in UTC

`generated_at` and `published_at` are emitted as `2026-09-21T13:50:02Z`. This is
what the examples in `05` §5.2 show. `Date.prototype.toISOString` would add
milliseconds and make every documented example wrong.

### `buildCatalog` returns dropped entries instead of hiding them

```ts
buildCatalog(input): { catalog: Catalog; skipped: SkippedEntry[] }
```

An entity marked `published` that cannot be rendered — no snapshot, no GLB, no
thumbnail — violates `03` §3.5 and is a bug in the publish path, not a client
error. It is left out of the catalog so the other entries keep working, and
returned in `skipped` so the API can log it. Throwing would take the whole
catalog down over one bad record; dropping silently would hide the bug for as
long as nobody counts the entries.

### `id` is carried on the in-memory document types

Firestore stores the id in the document reference, not the document. The types
in `shared/src/domain.ts` carry it anyway so the builder stays a pure function
of its argument. The repository layer attaches it on read and strips it on
write.

### Rigs are read live, not snapshotted

Unlike models and animations (see [0004](0004-published-snapshot.md)), a rig
entry is built from the current `rigs/{id}` document. `04` §4.6 already guards
rig edits: a change that breaks a published entity is rejected. `name` and
`root_bone` are display values, and `bone_count` cannot change in a way that
`04` §4.6 permits without the referencing entities being revalidated.
