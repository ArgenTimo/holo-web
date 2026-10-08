# 0037 — Automatic thumbnails; replacing a draft's file from the platform

**Stage:** 2026-10-08 · **Status:** accepted (improvements of the platform, the owner's go-ahead) · **Reversible:** yes

## Automatic thumbnails

A model cannot be published without a thumbnail (04 §4.5), and the console asked the operator to take each one by
hand. The platform API (`platform/`, 0035) now takes them **with the console itself**: a headless browser on this
computer's GPU opens `/models/<id>?autothumb=1`; the viewer, once the model is in, runs the same capture as the
«Снять превью» button (fixed framing, transparent, 1024²) and uploads it the same way — the storage trigger records it
(04 §4.8). One at a time; `POST /api/models/{id}/thumbnail`, `POST /api/thumbnails/missing`; the library shows
«снять превью: N без превью».

## Records whose files are gone

13 records (2026-10-08) point at a canonical GLB — and a source — that are no longer in the emulator's Storage (lost
with emulator data): the console cannot show them, a thumbnail cannot be taken. `GET /api/broken` lists them; a job
for one fails at once with that reason instead of waiting. `POST /api/models/{id}/replace` is the console's «Заменить
файл» (06 §6.1): the pointer moves first, then the bytes; the record keeps its id, name, rig and reviews. holo-hub
uses it to restore such a record from its catalogue copy of the same name — only on the operator's click.
