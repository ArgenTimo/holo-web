# 0017 — Where the pipeline's code lives

**Stage:** S3.5 · **Status:** accepted · **Reversible:** yes

## The problem

The converter worker and the Cloud Functions both need parts of what S3 built,
and they are separate npm workspaces that cannot import each other's `src`.

- `validateContent` — the worker runs it after conversion.
- `publishBlockers` — the functions need it to publish, the web UI needs it for
  the disabled button's tooltip (06 §6.3).
- `inspectGlb` — only the worker needs it, and it drags in a glTF parser.

## Decision

| Module | Lives in | Why |
|---|---|---|
| The validation rules (`04` §4.4, §4.5) | `shared` | Pure, no dependencies, wanted by all three |
| The `GlbInspection` **types** | `shared` | So the rules can be typed without the parser |
| `inspectGlb`, the **implementation** | `workers/converter` | The only place that reads a GLB |
| Blender scripts, the queue, the archive handling | `workers/converter` | Nothing else runs Blender |

The rules are a pure function of a `GlbInspection`, so their tests build
inspections directly rather than parsing a GLB. Parsing is tested where the
parser lives, against GLBs built in code.

### Alternative rejected: functions exports its `lib/` for the worker

Would need declaration output, an `exports` map, and `moduleResolution` raised
in the worker to something that understands one — three changes so that
importing `@holo/functions` does not also run `initializeApp()`.

### The one duplication accepted

`contentHash` is three lines of `node:crypto`, and exists in both `functions`
and `workers/converter`. Sharing it would put a Node built-in into the package
the browser bundles. Two copies of a digest is the cheaper mistake, and the
format is pinned by a test on both sides.
