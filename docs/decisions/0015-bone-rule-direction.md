# 0015 — Which way the bone rules point

**Stage:** S3 · **Status:** accepted, **please confirm** · **Reversible:** yes

## The contradiction

`04` §4.4 gave two rules that, for a model, describe the same condition with
two different severities:

| Code | Applies to | Severity | Check |
|---|---|---|---|
| `BONES_MISSING` | model, animation | error | "Every bone the file uses exists in the rig's `boneNames`" |
| `BONES_EXTRA` | model | warn | "Model has bones absent from the rig — tolerated, flagged" |

A model bone that is not in the rig satisfies both. They cannot both be meant.

## What settles it

`04` §4.4's own statement of purpose: `BONES_MISSING` "is the rule that makes
*any animation for rig X plays on any model with rig X* true".

For that to hold, the rules have to point in opposite directions:

- a **model** must carry **every bone the rig declares**. If it does not, some
  animation's tracks will target a bone it lacks — and that is exactly the
  failure §4.4 calls silent at runtime: the clip plays, nothing moves.
- an **animation** must target **only bones the rig declares**. If it targets
  something else, it cannot be guaranteed to drive a conforming model.

Under that reading `BONES_EXTRA` becomes meaningful and its wording becomes
exactly right: a model with bones beyond the rig is fine — a ponytail chain, a
prop bone — because nothing in the library animates them.

An animation is never checked for extra bones. Targeting a subset of the rig is
normal: a hand wave does not move the legs.

## Consequence worth knowing

A renamed bone raises **both**: one rig bone is absent from the model, and one
model bone is beyond the rig. That is correct and is what an operator wants to
see — the message names `Head` as missing and `Cranium` as extra, which is the
whole diagnosis in two lines.

## Why this was decided rather than asked

The alternative readings each make one of the two rules dead code, and `04` §4.6
states the guarantee the rules exist to produce. Implementing the reading that
makes that guarantee true is the only one that leaves both rules doing work.

**`04` §4.4 has been rewritten to say this unambiguously. If the intended
reading was different, this is the place to say so — it is one function and its
tests.**
