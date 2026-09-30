# 0031 — The effects contract with the app: who computes, who customizes

**Stage:** 2026-09-29 · **Status:** accepted (the owner's request) ·
**Reversible:** yes — two fields on each effect definition

## The request

The first front end with AR (`holo-viewer-webxr`) takes over the holo
effects. Effects that are *computed* and hide bugs — the glitch over
deformation, the contact points — stay here: the service computes and
stores them, the front end fetches and draws. Everything else moves to the
front end, editor included; in AR each effect gets an icon, outside AR the
user gets an editor per effect. The two projects talk only over the web, as
if they were on different machines. The probe object stays in the studio,
but contact with real objects in AR must behave the same. And the front end
must stop playing animations nobody verified.

## The decision

**Each effect definition says who computes it and whether the user may
change it** — the app does not need to know the effect by id to decide:

```json
{ "id": "holo_glitch",  "computed_by": "service", "customizable": false, … }
{ "id": "holo_rain",    "computed_by": "app",     "customizable": true,  … }
{ "id": "holo_shimmer", "computed_by": "app",     "customizable": true,  … }
```

- `computed_by: service` — the service precomputes what the effect needs
  (tracks, contact points) and the app only draws it. Its thresholds are the
  operator's: they decide what counts as a bug, which is not a matter of
  taste. The app may let the user turn it on and off, nothing more.
- `computed_by: app` — a shader and the model's `settings`. The model's
  settings are the author's defaults; the app may let the user override
  them (`customizable: true`), save that locally and share it.
- The app may add effects of its own (the web viewer adds "materialize",
  the model assembling from holo pixels when placed). They never come back
  to the service.

**Contact with the real world** uses the studio probe's rules, with what AR
knows in place of the probe: a point more than 1 cm below the detected
floor is inside it; with WebXR depth-sensing, a point behind the real
surface by less than 15 cm is inside an object (farther than that, the
object is merely in front of the model). Same `contactSpheres` math, same
margin.

**Only verified animations play.** An app plays the catalog's animations
for a model from `approved_animations` (`same_rig: true`, unless it
retargets); clips embedded in the model file are never shown — nobody
reviewed them.

**The catalog's ETag carries a shape revision** (`"c12s2"`). Adding these
fields changed the document without a `catalog_version` bump, and a client
holding `"c12"` would have got `304` forever. `CATALOG_SHAPE` in
`catalog-source.ts` is bumped whenever the builder's output changes shape.

## What we did not do

- **Move the operator's glitch thresholds to the user.** A user dialling the
  bug glitch down would show exactly the broken frames it exists to hide.
- **Send user looks back to the service.** A look lives on the device and
  in the share link (`#look=`); the service stays a catalog.
- **The probe in the front end.** The studio's probe exists to tune the
  contact glitch against a known object; in AR the real world is the probe.

## Consequences

- The web viewer is the reference front end: its math is checked against
  `GET /effects/holo_glitch/reference` to 4 decimals.
- A native app reads the same two fields; an effect it does not know with
  `computed_by: service` is safe to skip, one with `computed_by: app` is
  safe to skip too — both only decorate.
