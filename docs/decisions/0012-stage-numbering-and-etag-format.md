# 0012 — Stage S3.5, and the format in the catalog `ETag`

**Stage:** S3.5 · **Status:** accepted · **Reversible:** yes

## The converter stage is numbered S3.5

`10` gains a stage between S3 and S4 rather than renumbering S4–S8. Every stage
label already written down — in the plan, in commit messages, in the reports —
keeps meaning what it meant. A converter stage called "S4" and a viewer stage
that used to be called "S4" in the same repository is a needless trap.

## `?format=` is part of the catalog `ETag`

`GET /catalog` answers `ETag: "c17"`. `GET /catalog?format=usdz` answers
`ETag: "c17.usdz"`.

They are different documents at the same `catalog_version`, so they cannot share
a validator. Without this, a client that switched formats — or two clients on
different formats behind one cache — would send `If-None-Match: "c17"`, receive
`304`, and keep a catalog for the wrong format with no way to notice.

This is visible to the mobile app, but it is not a break: a client that never
sends `?format=` sees exactly the `ETag` it saw before. It is recorded in
`05` §5.3 and called out in the handover.

## Unknown `?format=` values are `BAD_REQUEST`

`05` §5.4 has a closed set of codes and `BAD_REQUEST` is the one that fits.
Ignoring an unrecognised value and returning the full catalog would mean an app
asking for a format the service does not have gets files it cannot open, and no
signal that it asked for something wrong.
