# 0022 — USDZ is off: not verified on a device

**Stage:** night 2026-09-22 (T5) · **Status:** **superseded** by
[0023](0023-four-delivery-formats.md) on 2026-09-28 — the owner asked for USDZ;
the flag below no longer exists. Kept as the record of why it was off.

## Decision

`OUTPUT_FORMATS` is `glb`. `usdz` listed there is ignored with a warning at
startup — «не проверено на устройстве, отключено» — unless
`HOLO_ENABLE_UNVERIFIED_USDZ=1`. The export code stays.

One function, `resolveOutputFormats` in `shared/src/output-formats.ts`, applies
the rule for all three readers: the functions (what a job asks for, what
publishing requires), the worker (what it produces), the web build (what the UI
says is required). None of them can disagree about USDZ.

## Why

Models and animations are separate entities; the phone puts an animation onto a
model itself. A USDZ binds one clip to its own skeleton (`11` §11.8), so a
model-USDZ and an animation-USDZ do not compose on the device the way two GLBs
do. The diagnostics already showed a clip lost on the way through USD
(`docs/STATUS.md` §5; the format matrix still shows it: a `.usdz` upload keeps
`Sit_Down` and loses `Idle_Breathe`). And nobody has put one on an iPhone.

## What it does not change

- `usdz` stays a valid `?format=` value and a valid entry in the catalog
  schema — the `05` contract is untouched. It simply matches nothing now.
- `.usdz` is still **accepted as an upload**: that is Blender reading USD, not
  the phone rendering it, and the matrix checks it.
- Published files are immutable (`00` rule 2). Anything published with a USDZ
  keeps serving it.

## Checked by

`shared/test/output-formats.test.ts`, `functions/test/config.test.ts`,
`workers/converter/test/config.test.ts`; red-proof `usdz-on-by-default`. The
format matrix on the live stand produced `glb` only after the change.
