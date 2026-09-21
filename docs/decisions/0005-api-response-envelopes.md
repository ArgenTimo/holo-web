# 0005 — Response shape of the endpoints `05` leaves open

**Stage:** S1 · **Status:** accepted · **Reversible:** no, once the mobile team ships

## The gap

`05` §5.1 names four endpoints besides `/catalog` and `/files` and says what
each *returns* in prose, but gives a JSON example only for `/catalog` and for
the error envelope. The exact body of `/models/{id}`, `/animations`, `/rigs` and
`/health` was undefined.

`/health` is the exception: `05` §5.1 does give it literally,
`{ "ok": true, "catalog_version": n }`.

## Decision

| Endpoint | Body |
|---|---|
| `GET /health` | `{ "ok": true, "catalog_version": 17 }` — as written in `05` §5.1 |
| `GET /models/{id}` | The model entry itself, unwrapped: exactly one element of `catalog.models` |
| `GET /animations?rig_id=` | `{ "animations": [ … ] }` |
| `GET /rigs` | `{ "rigs": [ … ] }` |

Entry objects are byte-identical to their counterparts inside `/catalog`. No
endpoint invents a field that the catalog does not already carry.

## Why

- Reusing the catalog entry types means one mapping, in the catalog builder, as
  `05` §5.2 requires — and a client can parse an entry with the same code
  wherever it arrived from.
- `/models/{id}` is unwrapped because `05` §5.1 calls it *"one published model
  entry"*, and an entry is what `catalog.models` contains.
- The list endpoints are wrapped under the same key the catalog uses, so a
  response is self-describing and there is somewhere to put pagination later
  without a breaking change. A bare top-level array has neither property.

## Status with the mobile team

Recorded here and called out in the handover: `docs/MOBILE-INTEGRATION.md`. The
mobile app needs only `/catalog` and `/files` for the documented sync flow
(`05` §5.5); these four are support and diagnostics. If the mobile team wants a
different shape, now is when it is free to change.
