# 0020 — No status claims something that is not true

**Stage:** night 2026-09-22 (T1) · **Status:** accepted (decided by the owner in
the night-run brief) · **Reversible:** yes

## Decision

1. **A conversion job that has failed for good writes `validation.status =
   'error'`** onto its record, with the job's code and message, in the same
   transaction that marks the job `failed`. A failure that will be retried
   leaves the record `pending`. A record a newer upload has taken over is not
   touched (`03` §3.4). Issues from an earlier check are kept.
2. **`.obj` and a bare `.gltf` are refused before a draft exists.** The browser
   checks first; the storage trigger checks again. `.gltf` inside a `.zip` is
   still accepted; `.obj` inside a `.zip` is refused by the converter with the
   same message.
3. **A draft whose file never arrived** is labelled «файл не загружен», not
   «ожидает проверки».

## Why

Measured on 2026-09-22 (`docs/STATUS.md` §5): a bare `.gltf` job failed with
`Missing resource 'm.bin'` and the card kept saying «ожидает проверки»; the
failure was visible only in the job section. `pending` means *something is on
its way*; after a final failure nothing is.

`.obj` has no skeleton, and `04` §4.4 makes `NO_SKIN` an error for every model:
accepting it meant accepting a file that can never be published. Static props
are future work and need a model `kind` without the skin requirement first.

## Not done, and why

`storage.rules` still accepts `source.obj` and `source.gltf`. The web client
writes the draft record *before* the bytes; a refusal in the rules would strand
that record at `pending` — the very lie this decision removes. The trigger's
refusal writes a readable error onto the record instead.

## Checked by

`functions/test/upload-intake.test.ts`, `web/test/upload-checks.test.ts`,
`web/test/status-labels.test.ts`, `workers/converter/test/workspace.test.ts`,
`workers/converter/test/queue.test.ts` — each with a `red-proof` mutation
(`intake-accepts-dead-ends` … `pending-without-a-file`), all shown red.
