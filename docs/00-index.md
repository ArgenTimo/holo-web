---
doc_id: index
project: holo-web
version: 1.0
audience: LLM-primary
---

# holo-web — Documentation Index

A small Firebase service that stores 3D character models, their rigs and their
animations, lets an operator upload, preview and publish them through a web UI,
and serves the published catalog to a mobile AR app over a REST API.

Pre-MVP scope. Runs locally on the Firebase Emulator Suite. No payments, no
users other than the operator.

## Reading order

| Doc | Read when | Depends on |
|---|---|---|
| `01-scope.md` | Always first. What this is and is not | — |
| `02-architecture.md` | Components, repo layout, network topology | 01 |
| `03-data-model.md` | Firestore collections, states, storage paths, versioning | 02 |
| `04-assets.md` | File formats, validation, rig compatibility, conversion | 03 |
| `05-api.md` | **The contract with the mobile app** | 03, 04 |
| `06-web-ui.md` | Operator screens and flows | 03, 04 |
| `07-security.md` | Auth, rules, local posture, pre-deployment checklist | 02, 03 |
| `08-local-dev.md` | Running locally, connecting a phone | 02 |
| `09-acceptance.md` | Definition of done and test plan | all |
| `10-implementation-plan.md` | Build order and stage exit criteria | all |
| `11-conversion.md` | Upload formats, the converter worker, output formats | 02, 03, 04 |
| `12-remote-access.md` | Reaching the service from outside this laptop | 02, 07, 08 |
| `SHARING.md` | `npm run share`: the link, and what to send with it | 05, 12 |
| `CONTENT-GUIDE.md` | Which models and animations fit the service — for finding or commissioning them | 04, 11 |

## Terms

| Term | Meaning |
|---|---|
| **Rig** | A named skeleton definition: an ordered list of bone names. Models and animations reference a rig. |
| **Model** | A character mesh bound to a rig. Runtime file is GLB. |
| **Source** | The file as the operator uploaded it, in whatever format. Stored, never served. |
| **Canonical GLB** | The normalised GLB every upload becomes. Preview, metadata, validation and every output format derive from it and from nothing else. |
| **Output format** | A runtime format the phone is offered, chosen by `OUTPUT_FORMATS`. |
| **Animation** | One or more clips authored for a rig. Plays on any model with the same rig. |
| **Draft** | Editable working state of an asset. Never visible to the app. |
| **Published** | An immutable, versioned snapshot visible through the API. |
| **Catalog** | The set of all published models, animations and the rigs they use, served as one document. |
| **Command** | A stable string key on an animation (`sit`, `walk`, `idle_breathe`) that the app maps to its UI. |

## Non-negotiable rules

1. **The phone never reads a source file.** Any upload is normalised to a
   canonical GLB, and the source — `.blend` above all — is never copied to
   `published/` and never served (`11` §11.3).
2. **Published files are immutable.** An update writes a new version path. A
   published URL, once issued, keeps working.
3. **The API returns URLs built from a configured public base URL**, never
   `localhost` and never raw Storage emulator URLs.
4. **The catalog shape follows the holo-app manifest contract** (see `05`). Fields
   that are unused in pre-MVP are still present with their neutral value.
5. **Content hashes are computed server-side.** The client never supplies them.
6. If a rule is not written here, it is undefined. Ask, do not invent.
