# 0027 — Effects; the first one: a holo glitch where an animation breaks the model

**Stage:** 2026-09-28 · **Status:** accepted (the owner's request) ·
**Reversible:** yes — additive fields, a collection, a callable

## The request

Effects, chosen where animations are chosen. The first: a "glitch" like a
hologram's, drawn *only where the model breaks* while animating — a knee
that collapses, a shoulder that stretches, a joint that folds into a crease.
Instead of the broken geometry the user sees a translucent, broken,
flickering hologram. With it on, every such bug of every animation is
covered. More effects with other triggers will follow. The app must receive
it and draw it; how was left to us.

## The decision: the service finds the places, the app draws spheres

The alternative — the app detecting deformation itself on the GPU — needs
the bind-shape positions as an extra vertex attribute and the skinning
matrices in the shader. RealityKit gives neither to a custom material. So:

1. **The service analyses** every model × animation pair
   (`shared/src/deformation.ts`): each frame at 15 fps, the mesh is skinned
   exactly as a phone skins it (linear blend skinning) and every triangle is
   compared with its bind shape:
   - *collapse* — area down to ½ and below (the inside of a bent knee);
   - *stretch* — an edge longer by half and more (a raised shoulder);
   - *crease* — the angle to a neighbour opened 50° and more past the bind
     shape's (a hard seam in the weights).
   Broken triangles are grouped by the bone that moves them most, then by
   place (≤ 10 cm apart); each place whose broken surface — area × severity —
   is at least 0.1 % of the model's surface becomes a **volume**: a sphere
   (≤ 20 cm) pinned to that bone, with a score 0..1 per frame (see
   Intensity below).
   Slivers — triangles a fraction of a millimetre wide that read ×7 stretched
   when nothing visible moved — are why it is area, not the worst triangle.
2. **The app draws** the glitch inside the spheres: each frame,
   `centre = boneWorld(t) × volume.center`, `intensity` read at the clip's
   time. Any engine can do that, and the iOS app already glitches where a
   foreign object passes through the model — a volume is such an object.

One algorithm, two feeders: the converter feeds it the glTF files
(`effect-analysis.ts`, channels bound by node *name* as the app binds them)
and writes `effectTracks/{model}__{animation}`; the console's viewer feeds it
from three.js for whatever is on screen, retargeted animations included.
Both give the same volumes — checked on the owner's Superhero model: five
clips, identical bones, peaks and reasons.

## Where things are

- **Registry** — `EFFECTS` in `shared/src/effects.ts`: `id`, `name`,
  `trigger` (`deformation`), `params` (colour, opacity, block size, dropout,
  jitter, flicker, scanlines, falloff). Code, not data: each needs a renderer.
- **On a model** — `enabledEffects: string[]`, set by the `setModelEffect`
  callable, which moves `catalog_version` when the model is published. Read
  live, like reviews (decision 0026), not frozen in the published snapshot.
- **Tracks** — the converter sweeps between jobs (one pair per pass, the
  queue first): for each model with an effect on, each animation of its rig;
  the published canonical GLB of each if published, the draft's otherwise.
  Keyed by both files' hashes and `DEFORMATION_ALGORITHM`: a re-upload, a
  publish or a better analysis recomputes it. A failure is stored too, so it
  is not retried until the files change.
- **Catalog** — top-level `effects` (definitions); per model
  `effects: [{ effect_id, tracks: [{ animation_id, url, content_hash,
  size_bytes }] }]`, a track listed only if computed from exactly the
  published files of both. `GET /api/v1/effect-tracks/{model}/{animation}`
  serves it, `404` for anything the catalog does not list.
- **Console** — under the model's animation list: «Голо-глитч»; the name
  shows it in the viewer over whatever plays, ✓ turns it on for the app. The
  animation page has the same switch next to the host model. Under the
  viewer: which places it covers and why, and «показать зоны целиком».
- **Rendering reference** — `web/src/viewer/glitch.ts`; the recipe for the
  app is in `docs/MOBILE-INTEGRATION.md` §8.

## Intensity (2026-09-28, the owner: "on the models there are I see nothing")

At first a place had to be clearly broken to count, and ordinary clips —
a walk on a Mixamo girl — showed nothing. Now the analysis is mild (area
down to 0.85, an edge 1.15× longer, a crease of 25°) and a volume's
per-frame value is a *score*: the mean severity over the broken surface,
counted once that surface is 0.02 % of the model's. Each model has an
**intensity** 0..1 (a slider next to the effect, saved on the model, in the
catalog as `effects[].intensity`) and what is drawn is
`shownIntensity(score, intensity)`: at 0 only scores above 0.6, faintly; at
0.5 (the default) from 0.3; at 1 from the first sign, at full strength.
One track serves every intensity; moving the slider does not recompute
anything. `DEFORMATION_ALGORITHM` 3.

## Bugs only, localised, detailed (2026-09-29, the owner)

- "Only bugs and artefacts, not any movement": the analysis counts a
  triangle from area down to 45 %, an edge 1.6× longer, a crease of 60° —
  tuned on the UE5 superheroes, where a walk, an idle, a jog and a sit show
  nothing at the default intensity, and a fully bent knee does. At 100 %
  the slider still never reaches ordinary movement.
- **One part through another** ("a hand through a leg — that zone and a
  little more"): each frame every vertex (15 000 samples at most) looks for
  the nearest point of *another part of the body* within 4 cm that was at
  least 12 cm away in the bind shape, and is inside when it lies behind that
  point's surface by 4 mm or more (full at 1.5 cm). Parts come from the
  humanoid role of the bone (a hand with its fingers — UE5's `*_leaf` tips
  included — forearm, upper arm, shoulder, torso, neck, head, thigh, shin,
  foot); parts that meet at a joint or press together by design (a fist, an
  armpit, a crotch, inner thighs) never count. Scored by depth, at two
  samples or more — not by area: fingers sunk into a thigh are a few square
  centimetres and glaring. Its spheres are pinned to its own part's bone and
  never merged across parts. (2026-09-29: the owner saw nothing on the
  sitting Mixamo girl whose fingers sink into her jeans; the area rule had
  hidden it. Now it glitches there; a walk and an idle on the superheroes
  stay clean.)
- Spheres are small: places are 8 cm cells per bone, a sphere is the zone
  plus 1.5 cm, 15 cm at most; overlapping ones of the same place merge into
  the smallest sphere around both.
- The look: 2-pt pixels; the surface's own colours bit-crushed, noisy,
  channels pulled apart band by band; cyan and magenta hologram pixels mixed
  in (12–30 % of them — an admixture, the surface's colours lead), keeping a
  trace of the surface; fine pixels and torn blocks drop out
  for the see-through. `DEFORMATION_ALGORITHM` 6.

## Settings, speed, the studio (2026-09-29, the owner)

- **Settings per model** instead of one intensity (`effectSettings`, in the
  catalog as `effects[].settings`): sensitivity, strength, minimum duration
  ("a collision of half a second need not glitch"), fade, zone size, style
  (`pixels` / `lines` / `mixed`). Applied at play time by `glitchTimeline` —
  one track serves every setting. An old `effectIntensity` reads as the
  sensitivity.
- **Precise contact**: places of a part inside another are 4 cm cells; a
  sphere is the contact and a centimetre, 8 cm at most; two of one part
  merge only while the union stays within 6 cm — a finger on a thigh
  glitches the fingertip, not the hand.
- **Speed**: the owner saw the glitch "on the 3rd–4th loop". The worker
  queued every clip picked; now a newer request replaces the one in progress
  between two batches of frames (`analyzeDeformationSteps`), the model is
  measured once per file, model files are cached, finished analyses are
  kept per model; a progress bar sits over the canvas. The "through" search
  keeps 12 points per grid cell: hair packed hundreds into one and a frame
  took seconds. On the 100k-triangle girl: a walk 2 s, a pick after three
  quick switches 5 s.
- **The studio**: the viewer left, a panel right with tabs — the animation
  list scrolling inside it (it used to push the page down), the effect with
  its switches, what it covers (place, reason, strength, seconds) and its
  settings.

## Not covered

- A mesh through itself within one bone's area, and clothing through the
  body on the same bone: parts are told apart by bone.
- Thresholds are tuned on the owner's UE5 and Mixamo models; a model that
  glitches where nothing looks wrong, or the reverse, is a threshold to
  revisit — each change bumps `DEFORMATION_ALGORITHM`.
- A retargeted animation (another rig) has no track: the app does not play
  it. The console still shows the glitch over it.
