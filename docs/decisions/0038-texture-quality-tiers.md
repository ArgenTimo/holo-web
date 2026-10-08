# 0038 — Texture quality tiers (graphics settings, as in games)

**Stage:** 2026-10-08 · **Status:** accepted (the owner's request — a contract addition he asked for explicitly) ·
**Reversible:** yes — `QUALITY_TIERS=` empty stops making tiers; old clients never saw them

## The request

Models go to phones; the texture studio now makes 8192² textures (micro detail after an upscale) that neither a
browser nor a phone can hold. «Условные параметры графики как в играх, от очень низких до ультра, для каждой версии
свои текстуры, отдельно хранящиеся, и в API выбор текстур.»

## The decision

- Tiers: `very_low` 512 · `low` 1024 · `medium` 2048 · `high` 4096 (the long side of every texture), plus
  `original` — the canonical GLB itself. A tier is made only when the original's textures are larger.
- The converter makes them after the outputs (`workers/converter/python/texture_tiers.py`, system **python3 with
  Pillow and numpy** — a new prerequisite, 08 §8.1): ONLY the images in the GLB change; the JSON and every other buffer
  view stay byte for byte — no Blender round trip that could move a bone or re-sample a clip. Normal maps are resized
  as vectors and renormalised. A failure there does not fail the job (the model stays publishable in its original).
- Stored as `FileSet.tiers` (`drafts/…/model.q<px>.glb`), with `FileSet.textureMaxPx`; published with the rest
  (`tier:<name>` copies), part of the content fingerprint — a model that gains tiers has new content to publish.
- Catalog: a model's `files` gets more `glb` entries **after** the original: `{format: "glb", quality, texture_px,
  url, content_hash, size_bytes}`; the original glb says `quality: "original"` when tiers exist. A client that ignores
  the field keeps taking the first glb — the original, as before. `GET /catalog?quality=<tier>` (and `/models/{id}`)
  leaves one glb per model: the largest not above the tier (the original counts by `texture_px`); the ETag carries it.
- The web demo and the effects studio choose by the device («auto»: phone / ≤4 GB → medium, else high) or by the
  user's «Графика» choice (`core/api.js` `fileOf(entry, 'glb', quality)`).

## Not done

- Geometry levels of detail. Measured: crimson v2.7 is 88 MB with 2K textures and still 80 MB with 1K — its 1.9 M
  triangles are the weight. For phones the mesh needs LODs too (a separate decision: decimation must keep skinning).
- Tiers for models published before this: «Пересобрать форматы» (regenerate) makes them, a republish ships them.
