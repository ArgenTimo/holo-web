# 0006 — `FileUrlStrategy` is keyed on the Storage path

**Stage:** S1 · **Status:** accepted · **Reversible:** yes

## Decision

```ts
interface FileUrlStrategy {
  urlForPublishedFile(path: string): string;  // throws on a non-published path
}
```

The one argument is the Storage path already recorded in `FileRef.path`. The
proxy implementation parses `published/{kind}/{id}/v{n}/{filename}` and emits
`{PUBLIC_BASE_URL}/api/v1/files/{kind}/{id}/v{n}/{filename}`.

Two things fail loudly rather than degrading:

- constructing the strategy with a `localhost`, `127.0.0.1` or `0.0.0.0` base
  URL throws at startup;
- passing a `drafts/…` path throws.

## Why

Keying on the path rather than on `(kind, id, version, filename)` means the
caller cannot assemble a location that disagrees with where the bytes actually
are. `FileRef.path` is the fact; everything else would be a restatement of it.

Throwing on a draft path turns "a draft file leaked into the catalog" from a
silent wrong answer into a crash in a code path that is covered by tests. The
same reasoning applies to the base URL: a `localhost` catalog is syntactically
perfect and completely dead on the phone, which is the single failure `02` §2.4
says breaks first.

## Note on the future `signed` implementation

`07` §7.2 requires switching to signed Storage URLs before any real deployment.
That implementation takes the same argument — it signs the object at `path` —
so nothing outside this module changes.
