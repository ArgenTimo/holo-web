---
doc_id: acceptance
depends_on: [all]
---

# 09 — Acceptance and Tests

## 9.1 End-to-end acceptance — the pre-MVP is done when all of this works

1. `npm run dev` then `npm run seed` on a clean checkout, with prerequisites met.
2. Log in as operator.
3. Create a rig. Import its bone names from a GLB.
4. Upload a model GLB and a `.blend`. Metadata and validation appear within
   seconds. `.blend` is listed as source.
5. The model renders in the viewer at correct scale against the 1.7 m reference.
6. Capture a thumbnail.
7. Upload an animation GLB for the same rig. Play it on the model in the viewer.
8. Upload an animation with a mismatched bone name. It is flagged
   `BONES_MISSING` and cannot be published.
9. Publish the model and the animation. `GET /api/v1/catalog` from **the phone's
   browser** returns both, with URLs on the LAN address.
10. The phone downloads the GLB via the returned URL.
11. Replace the model GLB and publish again: `version` increments,
    `catalog_version` increments, the **old** version's URL still downloads.
12. Repeat the catalog request with the previous `ETag` → `304` before the
    change, `200` after.
13. Unpublish the model: it disappears from the catalog; its files still download.
14. Restart the emulators: all of the above persists.

## 9.2 Automated tests

| Area | Tests |
|---|---|
| Catalog builder | Only published entities; snake_case mapping; `unlocked_by` always present; `.blend` never present; URLs built from `PUBLIC_BASE_URL` |
| Contract | Every catalog response validates against `catalog.schema.json` |
| Metadata extraction | Bone names, clip durations, height, triangle count on in-code fixtures |
| Validation | Each rule in `04` §4.4 fires on a constructed failing fixture and not on a passing one |
| Publish | Immutable paths; version increments only on content change; catalog version bumps; audit written; command uniqueness enforced |
| Stale trigger | Out-of-order extraction does not overwrite newer draft metadata |
| API | `304` on matching ETag; `NOT_FOUND` for drafts; JSON errors only |
| Rig edit | Change breaking a published entity is rejected with the affected list |

**Every new check must be shown failing once** on a deliberately broken input
before it is accepted. A test that has never been red is unverified.
