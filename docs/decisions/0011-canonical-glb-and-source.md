# 0011 — One canonical GLB; the source is never published

**Stage:** S3.5 · **Status:** accepted · **Reversible:** yes

## Decisions

### `FileSet` becomes source, canonical, outputs, thumbnail

```ts
interface FileSet {
  source?: FileRef;                            // as uploaded, any format
  canonical?: FileRef;                         // the normalised GLB
  outputs: Partial<Record<RuntimeFormat, FileRef>>;
  thumbnail?: FileRef;
}
```

The old members `glb`, `usdz` and `blend` are gone. `blend` in particular was a
member named after one specific source format, which stopped making sense the
moment six more were accepted.

**Only `outputs` is reachable from the catalog builder.** The source is not
excluded by a filter that someone has to remember; it is in a different field
that the builder never reads.

### The canonical GLB and the `glb` output are the same file

One path, one hash, two roles. Writing the same bytes twice under two names
would create a class of "which one is real" bugs in exchange for nothing —
storage is free locally and the hash proves the two are identical anyway.

If `glb` is ever dropped from `OUTPUT_FORMATS`, the file stays as the canonical
and simply stops being served, because the builder reads `outputs` and the
canonical is not in it.

### No source is ever copied to `published/`

`00` rule 1 and `03` §3.4 said this about `.blend`. Generalised to every source
format it is shorter, has no exceptions to remember, and is strictly safer: a
`.fbx` is no more loadable on the phone than a `.blend`.

The cost is that a USDZ upload round-trips through the canonical GLB rather than
being served as it arrived. That is the stated architecture — one path for all
formats — and it buys consistent units, axis and texture packing for every
entry, including ones the operator thought were already fine.

## Reversing it

`FileSet` is internal; nothing on the wire changes. A migration would have to
rewrite draft and published documents.
