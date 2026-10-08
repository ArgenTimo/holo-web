# holo-web

A small Firebase service that stores 3D character models, their rigs and their
animations, lets an operator upload, preview and publish them through a web UI,
and serves the published catalog to a mobile AR app over a REST API.

Pre-MVP. Runs locally on the Firebase Emulator Suite.

- **The specification is in [`docs/`](docs/).** Start at
  [`docs/00-index.md`](docs/00-index.md) — reading order, terms, and the rules
  that are not up for negotiation.
- **The mobile team needs only**
  [`docs/MOBILE-INTEGRATION.md`](docs/MOBILE-INTEGRATION.md) and
  [`shared/schema/catalog.schema.json`](shared/schema/catalog.schema.json).
- **Sharing the catalog with someone in another network or country:**
  [`docs/SHARING.md`](docs/SHARING.md) — `npm run share`, one link. Swagger UI
  for the API is at `{PUBLIC_BASE_URL}/api-docs/`.
- Decisions that the specification left open are recorded in
  [`docs/decisions/`](docs/decisions/).

## Getting it running

Prerequisites (`docs/08-local-dev.md` §8.1): **Node 20**, **Firebase CLI**,
**Java JDK 17+** (the Firestore and Storage emulators do not start without it),
and **Blender 4.2+** — which is required, not optional: every upload is
normalised through it. **python3 with Pillow and numpy** makes the texture quality tiers (decision 0038).

```bash
npm install
cp .env.example .env
npm run lan-ip          # prints the PUBLIC_BASE_URL line to paste into .env
npm run dev             # emulators, the converter worker, and the web dev server
npm run seed            # operator account and a sample rig
```

Then open the operator UI at <http://localhost:5173>, and
`{PUBLIC_BASE_URL}/api/v1/health` **in the phone's browser** — if that does not
open, nothing else will, and the problem is the network (`docs/08` §8.5).

`PUBLIC_BASE_URL` must be the laptop's LAN address. The dev script refuses to
start on `localhost`: a catalog built from it looks perfectly valid and is
completely dead on the device.

## Commands

| Command | Does |
|---|---|
| `npm run dev` | Everything: emulators on `0.0.0.0` with persistence, converter, web |
| `npm run share` | The same, plus a public HTTPS link to the API for someone outside your network ([`docs/SHARING.md`](docs/SHARING.md)) |
| `npm run seed` | Operator account and a sample rig. Idempotent |
| `npm test` | Builds, then every suite. Emulator-backed tests skip without emulators |
| `npm run red-proof` | Breaks the code on purpose and checks the right tests go red |
| `npm run matrix` | Every upload format through the live service (`docs/11` §11.11). Needs `npm run dev`, with its converter stopped |
| `npm run schema` | Regenerates the committed JSON Schema and the OpenAPI description (`/api-docs`) from the types |
| `npm run lan-ip` | Prints the address the phone needs |
| `npm run regenerate` | Re-derives the output formats for every record |
| `npm run reset` | Deletes the emulator state, after confirmation |

## Layout

```
shared/     the catalog contract, the domain types, and the pure rules
functions/  the REST API, the upload trigger, the publish callables
workers/    the converter: Blender, the job queue, the archive handling
web/        the operator UI
tools/      the seed script, and blend2glb for debugging an export flag
docs/       the specification, and the decisions taken against it
```

## On the tests

Every check in this repository has been shown failing on deliberately broken
input before it was accepted — a test that has never been red is unverified.
`scripts/red-proof.mjs` pairs each guarantee with a mutation that breaks it and
asserts the right tests go red. A mutation that leaves the suite green is a
finding: it means the guarantee is not actually covered. Several were.

Test 3D files are built in code. There are no binary fixtures: a committed
`.glb` cannot be reviewed or diffed, and nobody can say what is inside it a
year later.
