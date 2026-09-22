# 0019 — Every published version stays servable

**Stage:** S5 · **Status:** accepted · **Reversible:** yes, with a migration

## Decision

`models/{id}` and `animations/{id}` carry `publishedVersions`, a map from
`v{n}` to the `FileSet` published under that version. The publish callable adds
an entry; nothing is ever removed.

`GET /files/...` looks the requested path up across every entry, not only
`publishedFiles`.

## Why

`00` rule 2: *"A published URL, once issued, keeps working."* Acceptance step
11 says it outright — replace the model GLB, publish again, and the **old**
version's URL still downloads.

The API serves a file only when a record names it: the path in the URL is never
used to open a file, which is the endpoint's whole security property. With only
`publishedFiles` stored, a republish leaves the previous version's paths named
by nothing, and a phone mid-download gets a 404 from a URL that was valid a
second earlier.

## Alternative rejected: serve anything that exists under `published/`

Only the publish callable writes there, so existence would be a fair proxy for
authorisation. But it moves the answer from "the record says so" to "the
bucket happens to contain it", and the content hash for the `ETag` would then
have to come from Storage metadata rather than from the record that computed
it. An explicit allow-list is the smaller thing to reason about.

## Cost

One `FileSet` per publish, on the document. An entity published fifty times
carries fifty small objects. If that ever matters, the fix is to move the map
into a subcollection — the lookup is already behind one function.
