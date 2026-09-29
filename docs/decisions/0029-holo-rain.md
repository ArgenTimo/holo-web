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

## Rain with a direction (2026-09-29, the owner: "as realistic as possible,
a trajectory from top to bottom; from a couple of drops to a downpour")

The pixels no longer only blink. Three layers, all live:

- **Falling** — the world above the model is split into 4 mm vertical
  columns; some carry drops, one every `gap` metres, falling at
  `speed_m_s`, a head and a `streak_m` tail; two layers at different speeds
  so the rain has no rhythm. Where a column passes through the model the
  drop is drawn — down the head, the chest, the legs.
- **Splashing** — where a drop meets a surface facing up, single pixels.
- **Running** — slow short drops crawling down whatever does not face down.

Intensity is a square curve (`rainLevels`): at 0 a couple of drops on a
person at a time, at 1 over a thousand columns and a drop every 0.3 m — a
downpour. New settings: `speed_m_s`, `streak_m`, `trickle` (with
`intensity` and `drop_px`). Verified by eye on the owner's superhero at
40 % (a light rain) and 100 % (a downpour).

## Also in this change (the owner)

The contact glitch's test object got an opacity: at 100 % it is solid and
hides the model behind it, as a real object would (decision 0028).
