# 0035 — A local API for the holo platform (holo-hub)

**Stage:** 2026-10-07 · **Status:** accepted (the owner's request) · **Reversible:** yes — a separate process

## The request

holo-web joins the holo platform (holo-hub, `holo-models-processor/holo-hub`) as its publishing studio: a model
finished in the texture or the animation studio goes to holo-web in one step, its conversion and checks are seen in
the platform's activity bar, and the result can be taken back into the platform's catalogue. The owner chose «a
separate local API for the platform; the phone API stays as it is».

## The decision

`platform/` — a small Node process (`scripts/platform.sh`, systemd user unit `holo-web-platform`, `127.0.0.1:5010`)
with the platform's studio contract (`holo-hub/docs/STUDIO_TEMPLATE.md`). It does what the console does, by the same
path, so nothing downstream changes:

- **upload** writes the draft record first, pointing at the upload, then the bytes under `drafts/…` — the order of
  `web/src/lib/upload.ts` (03 §3.4); the storage trigger and the converter take it from there;
- **jobs** are `conversionJobs` with the console's own progress (`shared/src/job-progress.ts`);
- **publish** calls the `publish` callable, signed as a local operator — emulators only, like the effects studio's
  server (a real holo-web would refuse the unsigned token; deploying it is out of scope);
- **export** copies the draft's canonical GLB (or the latest published GLB) to a local file for the platform;
- **/ws** turns Firestore snapshots into events.

The phone API (`05`) and the catalog shape are unchanged. Only this computer may call it: the Host must be its own,
a browser Origin must be a local page (the hub, the studios, the console), sockets only from its own pages, the
console and programs.

The console got the platform's studio switcher and follows the platform (a model handed over opens in it). The model
page became tabs (animations · effects · publishing · properties). The effect panels stay: they set what the APP gets
per model (`enabledEffects`, the author's defaults — 0031) and the glitch thresholds the service computes with;
layered effects for the web demo's AR panel are built in the effects studio (0034).

## What we did not do

- Per-model effect presets (which studio presets a given model offers): that is a new catalog field — a contract
  change for the owner to decide.
- Claude sessions inside holo-web (a terminal per session, as the other studios have).
