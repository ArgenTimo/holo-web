# `blend2glb` — the converter's export, on one file

The same Blender scripts the converter worker runs (`workers/converter/blender`),
invoked directly on a file, without a queue or an emulator. This is how a
question about an export flag gets answered in one command instead of one
upload (`11` §11.9).

It is a debugging tool. Nothing in the service calls it.

## Usage

```bash
# any accepted source -> canonical GLB
./blend2glb.sh character.blend out.glb
./blend2glb.sh character.fbx  out.glb --mode model
./blend2glb.sh rig.blend      out.glb --mode animation   # armature and actions only

# canonical GLB -> USDZ (one clip: the action named, or whatever is bound)
./blend2glb.sh out.glb model.usdz --usdz --action Sit_Down

# canonical GLB -> a GLB holding one action
./blend2glb.sh out.glb sit.glb --clip Sit_Down

# read a USDZ back — the only honest way to check one (see below)
./blend2glb.sh model.usdz --inspect
```

It prints the script's JSON result: the Blender version, the actions found, the
textures that could not be resolved, and the error if there was one.

`BLENDER_BIN` overrides the binary. Without Blender on `PATH` the tool says so
and stops — it is a hard prerequisite for the whole service, not just for this
(`08` §8.1).

## Export flags

**The authoritative table is `docs/11-conversion.md` §11.10**, verified against
the Blender installed locally. It is not duplicated here, because two copies of
a flag list is one copy too many and this is the one that would go stale.

What that section records, in short:

| | |
|---|---|
| Verified against | Blender **5.2.2 LTS**, hash `d13f752e3b9c`, 2026-09-21 |
| GLB | `export_animation_mode='ACTIONS'` — every action becomes its own named clip. Everything else is a default |
| USDZ | `export_animation=True` and `convert_orientation=True` are **not** defaults and are both required |
| Scale | Survives exactly: 1.7000 m in, 1.7000 m out |

## Two things that will waste your afternoon otherwise

**A USDZ carries only the armature's active action.** Not a flag set wrongly —
USD binds one `SkelAnimation` to a skeleton where glTF holds a list. Export a
scene with two actions and you get one. `--action NAME` chooses which.

**`.usdc` is a binary crate format with a compressed token table.** Grepping it
for a string gives answers that are wrong in both directions — during this work
a grep reported one action present and another absent, and was right by
accident. `--inspect` imports the file back through Blender, which is the only
check worth trusting.

## Textures

A `.blend` that refers to its textures by external path loses them when it
travels alone: the file you upload does not contain them. The tool reports them
under `missing_images` and still produces the GLB, so you can see a white model
rather than a failure.

The fix is to pack them in Blender (`File → External Data → Pack Resources`) or
to send a `.zip` with the textures beside the model, which is what the service
accepts for exactly this reason (`11` §11.6).
