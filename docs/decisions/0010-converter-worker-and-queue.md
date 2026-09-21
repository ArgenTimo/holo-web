# 0010 — The converter is a worker on a Firestore queue

**Stage:** S3.5 · **Status:** accepted · **Reversible:** yes

## Decision

`workers/converter/` is a Node and TypeScript process started by `npm run dev`.
It takes work from `conversionJobs` in Firestore, shells out to
`blender -b --python`, and writes results back through the Admin SDK.

It is not an HTTP service and not a Cloud Function.

## Why a queue and not a call

Cloud Functions cannot run Blender, so the work has to leave the functions
runtime whatever happens. Given that, the queue buys three things a direct call
would not:

- **The upload path never waits for Blender.** A 200 MB `.blend` can take
  minutes; the trigger that queues the job returns immediately.
- **Restarting the worker loses nothing.** A job whose lease expires is claimed
  again. A crash mid-Blender costs one retry, not one upload.
- **Deployment changes nothing.** The container version of the worker reads the
  same queue. `07` §7.2 item 9 records what is needed, and none of it is a
  change to this design.

## Claiming

A job moves `queued → running` inside a transaction that also writes
`workerId` and `leaseExpiresAt`. Two workers cannot hold one job. A `running`
job past its lease is claimable again, which is how a killed worker's work
returns to the queue without anyone noticing it died.

`attempt` caps that at one retry. Beyond it the job is `failed` with the tail of
Blender's stderr, because a job that retries forever is a job nobody looks at.

## Staleness

The worker writes nothing when `uploadId` is no longer the draft's
`currentUploadId`. This is the same rule the extraction trigger already follows
(`03` §3.4), for the same reason: a slow job must not overwrite the metadata of
an upload that replaced it.
