# 0009 — API skeleton: mount points, CORS and the error envelope

**Stage:** S0 · **Status:** accepted · **Reversible:** yes

## Decision

The `api` function is one Express app, assembled from explicit dependencies so
the whole surface is testable without Firestore, Storage or an emulator.

### Mounted at both `/api/v1` and `/v1`

Hosting rewrites `/api/**` to the function and passes the original path, so
`/api/v1` is the real mount point and the one `05` §5.1 documents. `/v1` is
mounted as well so the function can be hit directly on port 5001 while
debugging without the path differing between the two routes. The phone only
ever uses `PUBLIC_BASE_URL/api/v1`.

### CORS is open

`Access-Control-Allow-Origin: *` on a read-only API that serves published
content and accepts no credentials. Locking CORS to the web origin is item 5 of
the `07` §7.2 pre-deployment checklist, and doing it now would only make the
Vite dev server a special case.

### No error path may emit HTML

Express's default 404 and error pages are HTML. `05` §5.4 says never return
HTML, so the app ends with an explicit JSON 404 route and an error handler that
maps anything thrown to the closed set of codes.

An unexpected error is logged with its detail and answered with a generic
`INTERNAL` message. The reason stays in the emulator log, where it is useful,
rather than in a response body, where it tells a caller about internals.

### `catalog_version` is 0 before anything is published

`meta/catalog` does not exist until the first publish. `/health` answers `0`
rather than failing: the catalog is genuinely empty, and `/health` is what the
operator uses to find out whether the phone can reach the laptop at all
(`08` §8.5). It must not depend on anything having been published.
