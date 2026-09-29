# 0030 — The holo shimmer

**Stage:** 2026-09-29 · **Status:** accepted (the owner's request) ·
**Reversible:** yes — an effect in the registry, settings on the model

## The request

An effect like the rain: a base hologram flicker plus, now and then, a
glitch band top to bottom. Goals: (1) show that the model is a hologram,
but not glaringly; (2) a beautiful shimmer — micro pixels, as if glitter
were used. All controllable.

## The decision

`holo_shimmer`, a third trigger: `always` — if the model has it, it is on
whenever the model is shown. A shader, nothing precomputed:

- **The quiet hologram**: a slight cool tint, scanlines climbing slowly,
  a glow along the silhouette (fresnel from the surface's screen-space
  normal), a flicker of brightness with a rare dip, like a projector.
- **Glitter**: pixels on their own clocks twinkle (up and down over
  `glitter_life_s`) in white or the hologram colours, more along the
  silhouette where light would glance.
- **The sweep**: every ~`sweep_every_s` (jittered by the shader's hash of the
  cycle) a band `sweep_height_m` tall travels down the model at
  `sweep_speed_m_s`; it joins the glitch's mask, so it glitches with the
  glitch's own look and style. Its position is computed once per frame on
  the CPU (`sweepAt`), identically in the viewer and the app.

Settings (`ShimmerSettings`): hologram, rim, flicker, glitter, glitter_px,
sweep_every_s (0 — never), sweep_height_m, sweep_speed_m_s, sweep_strength.
Console: «Голо-мерцание» under «Эффекты», in three groups. Verified by eye
on the owner's Superhero female: glitter, rim, and a band crossing the chest.
MOBILE-INTEGRATION §11 has the shader.

## Follow-up (2026-09-29, the owner)

- **Glitter down to single pixels**: density on a cubic curve
  (`glitterDensity`), and a sine-free hash for the chance — the sine hash's
  float steps (~0.003) made a 0.004 % chance tens of times too likely, so
  "8 %" showed dozens of sparks; now it shows a few. The rain's column and
  splash chances use the same hash (its "couple of drops" was too many for
  the same reason).
- **Direction**: `sweep_direction` — `down` or `up`.
- **Always the whole way**: the period is at least the crossing time; the
  start is jittered only within what is left of it. A test proves it.
- **Semi-transparency**: `opacity` 0.1..1, applied to every material's own
  opacity.

### See-through as a whole (2026-09-29, the owner)

"I must not see the inside, or the body behind the see-through part."
Blending each triangle on its own showed exactly that. Now each mesh has a
depth-only twin drawn first among the transparent (after the opaque world),
a hair behind; the colour pass tests *less or equal* and lands on the
nearest surface alone. Checked on a crouch: through the front knee, the
floor — not the other leg.
