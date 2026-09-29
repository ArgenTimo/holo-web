# 0026 — An animation approved for a model

**Stage:** 2026-09-28 · **Status:** accepted (the owner's request) ·
**Reversible:** yes — the field is additive, the reviews stay in Firestore

## The request

On the model page, beside the animation being watched: «подходит» (✓) — the
animation is correct on this model, serve it for this model on the API — and
«не подходит» (✕). Approved ones at the top of the list, rejected ones at the
bottom, greyed. Both kept in the database for later analysis.

## What was built

- **`animationReviews/{modelId}__{animationId}`**, one document per pair:
  `verdict` (`approved` | `rejected` | `null` when withdrawn), the two rigs at
  the time, `retargeted` (the rigs differed — the operator judged a preview
  moved across skeletons), who and when, and a `history` of every verdict,
  withdrawals included (`cleared`). Nothing is deleted: a withdrawn verdict is
  a record too.
- Written only by the **`reviewAnimation`** callable (rules: read for the
  operator, write for nobody). In the same transaction it bumps the catalog
  version when — and only when — what the API serves changed: both records
  published and approved-ness flipped. The invariant "catalog_version changes
  iff the catalog changes" holds.
- **The catalog**: every model has `approved_animations: [{ animation_id,
  same_rig }]`, in the order approved, listing only animations the catalog
  itself carries (published, and in the requested `format`). Always present,
  `[]` when none.
- **`GET /api/v1/animations?model_id={id}`**: those animations as full
  entries; `404` for a model not in the catalog. Combines with `rig_id`.
- **The console**: the model page's animation dropdown is now a list with a
  search box. Order: approved, the model's own rig, other rigs, rejected
  (`reviewRank`). ✓ and ✕ are small round buttons in front of each name;
  clicking a set verdict withdraws it.

## `same_rig: false`

The console previews any animation on any model by retargeting
(`retarget.ts`). The API does not retarget: a file's tracks bind by bone
name. An approval with `same_rig: false` records that the operator liked the
retargeted preview; an app that plays by bone name must still skip it (05
§5.5 rule 6) until the service ships retargeted files. It is in the catalog
so that choice is the app's, and visible.

## Rejected

Rejections are not in the catalog: the API serves what was approved, and
"not rejected" is not a verdict. They are in `animationReviews` for analysis.
