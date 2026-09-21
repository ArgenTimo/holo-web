---
doc_id: security
depends_on: [architecture, data-model]
---

# 07 — Security

## 7.1 Local posture

Pre-MVP runs on emulators on a trusted local network. Security here exists to
keep the patterns correct, not to defend a public surface.

| Surface | Rule |
|---|---|
| Web UI | Requires an authenticated operator |
| Firestore | Read and write only for authenticated users. The API uses the Admin SDK and bypasses rules |
| Storage | Write only for authenticated users, only under `drafts/`. **No direct reads** — files reach the app through the API |
| `published/` | Written only by the publish callable via Admin SDK. Never by the client |
| Callables | `publish`, `unpublish` require authentication |
| Converter worker | Runs beside the emulators with Admin SDK credentials. Not reachable over the network; it only reads a Firestore queue |
| Blender | Opens operator-supplied files. Runs with `--factory-startup` and without `--enable-autoexec`, so a `.blend` cannot execute its embedded scripts |
| API | Public read-only, published content only |

Operator account is created by `tools/seed`. Credentials come from environment,
never committed.

## 7.2 Before any non-local deployment — mandatory

None of this is needed locally. All of it is needed before the service is
reachable from the internet:

1. Replace the `demo-` project with a real project.
2. Switch `FileUrlStrategy` from `proxy` to `signed` — production HTTP function
   responses are size-limited and cannot stream large GLBs.
3. App Check on the API.
4. Rate limiting on the API.
5. Lock CORS to the web origin.
6. Restrict operator sign-up; disable self-registration.
7. Budget alerts on Storage egress.
8. Review storage rules for size and content type.
9. Package the converter as a container with Blender installed and run it as a
   long-lived service. The architecture does not change — it still takes work
   from `conversionJobs` and never becomes a function (`11` §11.1). Give it its
   own service account, restricted to Firestore and the Storage prefixes it
   writes.
10. Treat every uploaded file as hostile input to Blender. Locally the operator
   is trusted; publicly, uploads must be size-capped before they reach the
   worker, run in a sandbox with no network, and be time-limited by something
   stronger than the job timeout.
11. Move the Functions runtime to Node 22 and `firebase-admin` to 14. The
   Node 20 runtime pins `firebase-admin` to 13, which carries nine moderate
   transitive advisories (`decisions/0003`). Harmless on a trusted local
   network, not harmless on the internet.

This list lives here so nobody discovers it after the first deployment.
