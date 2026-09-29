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
