# 0034 — Effect presets: the studio's effects stored here, served in the catalog

**Stage:** 2026-10-07 · **Status:** accepted (the owner's request) ·
**Amends:** 0031 · **Reversible:** yes — one collection, four callables, one
catalog field

## The request

The owner is building a local effects studio: a plain browser page, no build
step, that composes visual effects for the models as JSON — a preset is a
stack of layers. The presets must be stored in holo-web, and the ones marked
"in the AR UI" must reach the public demo app through the catalog.

## What changes in 0031

0031 said the app's own effects "never come back to the service". That still
holds for **drawing**: the service neither renders nor evaluates a preset, and
the app draws every layer itself. What changes is that holo-web now stores the
**description** of an app-drawn effect — the preset — and serves the ones in
the UI, so every copy of the app shows the same set without a release. User
looks (`#look=`) still live on the device.

## The decision

**Collection `effectPresets/{fxp_…}`** (03 §3.1): `name`, `icon`, `version`,
`inUi`, `order`, `definition`, `createdAt`/`updatedAt`, `createdBy`/
`updatedBy`. camelCase like every document; `definition` is stored as the
wire has it (snake_case), because it goes to the catalog unchanged. Rules:
read if signed in, write never — only the callables write.

**Callables**, signed-in only, like `setModelEffect`; `cors` is the v2
default (`true`), so the studio's page on `http://127.0.0.1:8091` or
`http://localhost:8091` calls them over plain HTTP with an Auth-emulator ID
token:

| Callable | Request | Response |
|---|---|---|
| `saveEffectPreset` | `{ id?, name, icon, definition }` | `{ id, version }` — no `id`: created at version 1, not in the UI; with `id`: version + 1 |
| `deleteEffectPreset` | `{ id }` | `{ ok: true }` |
| `setEffectPresetsUi` | `{ items: [{ id, in_ui, order }] }` (≤ 200) | `{ ok: true }` — all or none, one transaction |
| `listEffectPresets` | `{}` | `{ presets: [{ id, name, icon, version, in_ui, order, definition, created_at, updated_at, created_by, updated_by }] }` — in the UI first by `order`, then the rest; by name within; timestamps ISO-8601 |

Errors are the callables' usual `HttpsError`s: `unauthenticated`,
`invalid-argument` (with what is wrong), `not-found`.

**`catalog_version` moves if and only if the catalog does** (03 §3.5): saving
or deleting a preset that is in the UI bumps it; `setEffectPresetsUi` bumps
it when the shown set or the order of a shown preset changed — not for a
hidden preset's order, not for a repeat of the same state.

**The check is structural only** (`shared/src/effect-presets.ts`). The service
does not list layer types or param names: the app skips a type it does not
know, so the studio adds layer kinds without a backend change. What is
checked: `trigger` `always|place`; `duration_s` 0..600; `loop` bool; 1..16
layers, each a `type` `/^[a-z0-9_]{1,32}$/`, optional `enabled` bool, ≤ 48
params named `/^[A-Za-z0-9_]{1,32}$/` (no Firestore-reserved `__x__`); a
param is a finite number, a string ≤ 64 chars, a bool, 1..4 colour strings,
or a curve — `{ramp:[a,b], seconds>0, delay_s?≥0, loop?, ease?}`,
`{pulse:[a,b], hz>0}`, `{flicker:[a,b], hz>0}`, with no other keys; the
definition has no keys but its four and is ≤ 16 KB as JSON. `name` 1..60
trimmed; `icon` `/^[a-z0-9_-]{1,32}$/`.

**Catalog:** top-level `effect_presets: [{ id, name, icon, version, order,
definition }]` — `inUi` only, by `order`, then `name` (code points), then
`id`; `[]` when none (00 rule 4). `?format=` does not touch it. A stored
definition that no longer passes the check is dropped and reported, like any
entry that cannot be represented. The shape changed without a
`catalog_version` bump, so the ETag's shape revision is now **`s4`** (0031).

**Friend instance:** `friend:release` snapshots the presets in the UI only —
what the friend's catalog would show; the rest are the studio's work in
progress.

## What we did not do

- **Whitelist layer types or params.** It would make every new effect kind a
  backend change and buy nothing: the app is the only thing that knows what a
  type means.
- **Audit entries.** The audit trail records publish and unpublish of
  entities (03 §3.1), and no effect callable writes one; presets follow
  `setModelEffect`.
- **A console page for presets.** The studio is the editor; the console can
  read the collection when it needs to.
- **Presets per model.** A preset is global, like the effect definitions; the
  app applies it to whatever model is placed.

## Consequences

- A client that draws no presets ignores `effect_presets`; one that does
  caches a parsed preset by `id` + `version`.
- The studio needs the Functions and Auth emulators of the dev stand to save.
