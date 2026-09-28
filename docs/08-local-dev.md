---
doc_id: local-dev
depends_on: [architecture]
---

# 08 — Local Development

## 8.1 Prerequisites

| Tool | Version | Why |
|---|---|---|
| Node.js | 20 LTS | Functions runtime and web tooling |
| Firebase CLI | current | `npm i -g firebase-tools` |
| **Java JDK** | **17+** | **Required by the Firestore and Storage emulators.** Most common reason emulators fail to start |
| **Blender** | **4.2+** | **Required.** The converter normalises every upload through it (`11`). Nothing can be uploaded without it. Verified here against 5.2.2 LTS |
| **unar** | any | Unpacks `.rar`, `.7z` and archives inside an archive (`sudo apt install unar`). `7z` from p7zip is a fallback that cannot open RAR5 |

## 8.2 Configuration

`.env` at repo root (gitignored), `.env.example` committed:

```
PUBLIC_BASE_URL=http://192.168.1.20:5000
OPERATOR_EMAIL=operator@holo.local
OPERATOR_PASSWORD=change-me

# Delivery formats the API offers (11 §11.4). Comma-separated, from
# glb,usdz,fbx,obj; empty means all four. obj is produced for models only.
# Widening this makes existing records unpublishable until they are
# regenerated — that is deliberate.
#
# Read at startup by BOTH the functions and the converter worker, so changing it
# means restarting `npm run dev`, not just editing this file. If the two ever
# disagree, the worker refuses to start, and refuses any job queued under the
# other set, saying which (T5).
OUTPUT_FORMATS=glb,usdz,fbx,obj

# Seconds between snapshots of the emulator data; 0 disables (§8.6).
EMULATOR_SNAPSHOT_EVERY_S=120

# Path to the Blender binary, if it is not on PATH.
BLENDER_BIN=blender
# Seconds before a conversion job is killed and becomes eligible for its one retry.
CONVERSION_TIMEOUT_S=300
```

`PUBLIC_BASE_URL` must be the laptop's **LAN address**, not `localhost`. A helper
script prints the detected LAN address.

## 8.3 Commands

| Command | Does |
|---|---|
| `npm install` | Installs all workspaces |
| `npm run dev` | Builds shared, functions and the converter, starts all emulators on `0.0.0.0` with `--import=./.emulator-data --export-on-exit`, starts the converter worker and the web dev server |
| `npm run share` | `npm run dev` behind a public HTTPS tunnel to port 5000 only (`12` §12.2, `SHARING.md`) |
| `npm run seed` | Creates the operator account and a sample rig |
| `npm run schema` | Regenerates `shared/schema/catalog.schema.json` |
| `npm test` | Unit tests plus emulator integration tests |
| `npm run reset` | Deletes `.emulator-data/` after confirmation |
| `npm run lan-ip` | Prints the address to put into `PUBLIC_BASE_URL` |
| `npm run red-proof` | Breaks the code on purpose and checks the right tests go red (`decisions/0008`) |
| `npm run install-hooks` | Points git at `scripts/hooks` — refuses a commit taken while red-proof has a mutation applied (`decisions/0018`) |
| `npm run doctor` | Checks the whole chain — tools, config, service, and what the phone would actually receive |
| `npm run converter` | Runs the converter worker alone, against already-running emulators |
| `npm run regenerate` | Queues a regeneration of the output formats for every record (`11` §11.4) |
| `npm run emulators` | Emulators only, without the web dev server |
| `npm run matrix` | Every upload format through the live service (`11` §11.11) |

## 8.4 Emulator ports

| Emulator | Port |
|---|---|
| Hosting (web + `/api`) | 5000 |
| Functions | 5001 |
| Firestore | 8080 |
| Auth | 9099 |
| Storage | 9199 |
| Emulator UI | 4000 |

All bound to `0.0.0.0` in `firebase.json` **except the Emulator UI, which is on
`127.0.0.1`**: it is a database console with no password, and the phone never
needs it. Open it on the laptop at <http://127.0.0.1:4000>. Hosting and
Functions must stay on `0.0.0.0` — the phone and the operator's browser reach
them over the LAN. A test (`functions/test/stand-config.test.ts`) holds this.

## 8.5 Connecting the phone

1. Phone and laptop on the same Wi-Fi.
2. `npm run lan-ip`, put the address into `PUBLIC_BASE_URL`, restart `npm run dev`.
3. Open `http://<lan-ip>:5000/api/v1/health` **in the phone's browser first.** If
   it does not open, the app will not either — fix the network before touching
   the app.
4. If it does not open: check the laptop firewall (on Ubuntu `ufw` may block
   port 5000), and check the router does not isolate wireless clients.
5. iOS app debug build needs the two `Info.plist` keys from `05` §5.6.

`npm run doctor` asks all of these in order and prints the fix rather than the
symptom. To reach the service from outside this network at all, see `12`.

## 8.6 Persistence

Uploaded models live in `.emulator-data/`. Stopping emulators with Ctrl+C
exports state. Killing the process hard (`kill -9`, an OOM kill, a closed task)
used to lose everything since the last clean exit — the owner lost an uploaded
model that way twice.

So `npm run dev` and `npm run emulators` also take a **snapshot every
`EMULATOR_SNAPSHOT_EVERY_S` seconds** (default 120) with
`scripts/emulator-snapshot.mjs`. A hard kill now loses at most that much. The
snapshot is exported to `.emulator-data.next` and swapped in by two renames only
once it is complete; a failed export keeps the previous one. If a kill lands
between the renames, the data is in `.emulator-data.prev`, and the next start
puts it back before importing (`--recover`, run by `scripts/lib.sh`).
