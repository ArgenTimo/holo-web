# 0033 — One hologram style for every effect; the holo wireframe

**Stage:** 2026-10-03 · **Status:** accepted (the owner's request) ·
**Reversible:** yes — two effects in the registry, settings on the model

## The request

A new effect, cheap: the polygon mesh, outlined in a chosen colour, with the
hologram's band passing over it — lighting it up, not glitching. And: every
holo effect must agree and be steered from one place; the glitch the service
computes over bugs must look like the model does in hologram mode — redo it.

## The decision

**`holo_style`** — the look of every holo effect on a model: the palette
(`color`, `color2`), how far the surface takes it (`tint`), the scanlines
(`scanlines_per_m`, `scanline_strength`), the glow, the hologram's pixel. No
switch: it goes to the app with any effect that is on. The operator sets it
once, on the «Эффекты» tab, first panel.

The renderer has **one set of hologram functions** — palette, scanlines, the
surface as hologram, fresnel (`web/src/viewer/glitch.ts`, `HOLO`;
MOBILE-INTEGRATION §12) — and every effect draws through them:

- the shimmer: `holoSurface(c, p, hologram × 0.6)`, its rim, flicker, glitter;
- **the glitch over bugs and contacts, redone**: no longer the surface's own
  colours bit-crushed with the channels pulled apart (a broken video, not a
  hologram), but `holoSurface(c, p, 1)` — the same hologram, all of it — that
  fails: whole scanlines torn out, its pixels dropping out in the glitch's
  style (pixels, lines, mixed), flickering as one, palette pixels flaring,
  slices jumping sideways as before;
- the rain and the wireframe: the same palette and scanlines.

**`holo_wireframe`** — the mesh's edges in `mix(color, color2, color_mix)`,
faint (`opacity`, along the scanlines), and a band (`sweepAt`, the shimmer's
arithmetic) that brightens them. Inside a glitch volume the edges fail with
it. Drawn cheaply: a twin of each mesh on the same skeleton with a wireframe
material, blended, no depth writes, pulled a hair towards the camera — the
see-through's depth pass is built the same way.

The catalog's shape changed (a new entry in a model's `effects`): the ETag's
shape revision is now `s3` (decision 0031).

## What we did not do

- **Line width.** WebGL draws lines one pixel wide; wider needs barycentric
  edges in the surface shader, a second geometry. One pixel reads well.
- **Thin out a dense mesh's edges.** A high-poly model's edges merge into a
  fill at a distance. Instead the visibility is on a curve: the edges' alpha
  is `0.15 × opacity²` (`wireAlpha`) — 0.15 at the top, where the first
  version had its 15 %, and most of the slider for the faint end (the
  owner, 2026-10-03).
- **Restyle the bug glitch per user.** The glitch is still the operator's
  (`customizable: false`); what changed is that its look follows the style.

## Consequences

- Palette fields in the definitions' `params` are defaults only; a model's
  `holo_style` wins. They stay, for apps that read them (no removal without
  notice).
- Glitter keeps its own size and is drawn like the rain's splashes — a
  single pixel flashing at once and fading, palette with a white heart, at
  5 Hz for 0.18 s: the owner found them prettier than the old twinkle. The
  style's pixel is the glitch's.
