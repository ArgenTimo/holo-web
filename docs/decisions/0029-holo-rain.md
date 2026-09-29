# 0029 — The holo rain

**Stage:** 2026-09-29 · **Status:** accepted (the owner's request) ·
**Reversible:** yes — an effect in the registry, settings on the model

## The request

Rain, without drawing rain: random micro glitches from above, very small —
single pixels; its intensity adjustable; in the app turned on separately, by
a signal.

## The decision

A second effect, `holo_rain`, with a new trigger: `signal` — the app decides
when (its weather, a scene), the service does not. It is a shader and
nothing else: on fragments whose surface faces up (normal·up from
`up_from`, full at 0.75, from the screen-space derivatives of the world
position — works on every material), each pixel runs its own clock; in each
slot it may take a drop (probability `intensity × signal × density × up`)
that flashes in one of the two hologram colours and fades over
`drop_life_s`; a fifth of the drops punch through. Nothing precomputed, no
tracks, no files.

- Registry (`EFFECTS`): `holo_rain`, params `color`, `color2`, `rate_hz`,
  `drop_life_s`, `up_from`, `density`.
- On the model: `effectSettings.holo_rain = { intensity, drop_px }`
  (`RainSettings`); in the catalog `effects[{ effect_id: 'holo_rain',
  settings, tracks: [], contact_points: null }]`.
- The console: under «Эффекты», «Голо-дождь» — shown on demand, available to
  the app or not, intensity and drop size saved on the model, and «Сигнал
  приложения» — a preview-only stand-in for the app's signal.
- MOBILE-INTEGRATION §10: the shader, line for line.

## Also in this change (the owner)

The contact glitch's test object got an opacity: at 100 % it is solid and
hides the model behind it, as a real object would (decision 0028).
