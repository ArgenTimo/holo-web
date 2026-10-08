#!/usr/bin/env python3
"""Quality tiers of a GLB (decision 0038): the same GLB with its textures at most N px on the long side.

ONLY the images change: the JSON keeps every node, mesh, skin, animation and material as it is, the binary chunk keeps
every other buffer view byte for byte — no import / export round trip that could move a bone or re-sample an
animation. Normal maps are resized as vectors and renormalised (averaging their RGB flattens the relief); the other
images are resized with a box / Lanczos filter and keep their format (PNG stays PNG, JPEG stays JPEG).

usage: texture_tiers.py <input.glb> <out_dir> <px> [<px> …]   (system python3 with Pillow + numpy)
prints one JSON line: {"ok": true, "max_px": 8192, "tiers": [{"px": 4096, "path": "…", "bytes": n}, …]} — a tier is
written only when some texture is larger than it."""
from __future__ import annotations

import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

# The GLB comes from an upload: decode only the formats a glTF may carry (PNG, JPEG, WebP) — Pillow would otherwise
# guess any format, some of which call external programs — and check the size from the header BEFORE decoding,
# so a tiny file claiming a huge image cannot exhaust memory (security review 2026-10-08).
MAX_SIDE = 16384
Image.MAX_IMAGE_PIXELS = MAX_SIDE * MAX_SIDE
ALLOWED_FORMATS = ("PNG", "JPEG", "WEBP")
MAX_TOTAL_PIXELS = 400_000_000      # all images of one GLB together (three 8192² maps = 201 M) — decoded at once
MAX_GLB_BYTES = 2 * 1024 ** 3
JSON_CHUNK, BIN_CHUNK = 0x4E4F534A, 0x004E4942


def read_glb(path: Path) -> tuple[dict, bytes]:
    if path.stat().st_size > MAX_GLB_BYTES:                 # before reading it into memory
        raise ValueError("GLB larger than 2 GB")
    data = path.read_bytes()
    magic, version, _ = struct.unpack_from("<III", data, 0)
    if magic != 0x46546C67 or version != 2:
        raise ValueError("not a GLB v2")
    off, gltf, binary = 12, None, b""
    while off < len(data):
        length, kind = struct.unpack_from("<II", data, off)
        chunk = data[off + 8: off + 8 + length]
        if kind == JSON_CHUNK:
            gltf = json.loads(chunk.decode("utf-8"))
        elif kind == BIN_CHUNK:
            binary = chunk
        off += 8 + length
    if gltf is None:
        raise ValueError("GLB without a JSON chunk")
    return gltf, binary


def write_glb(path: Path, gltf: dict, binary: bytes) -> None:
    js = json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    js += b" " * ((4 - len(js) % 4) % 4)
    binary += b"\0" * ((4 - len(binary) % 4) % 4)
    total = 12 + 8 + len(js) + (8 + len(binary) if binary else 0)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), JSON_CHUNK) + js)
        if binary:
            f.write(struct.pack("<II", len(binary), BIN_CHUNK) + binary)


def normal_images(gltf: dict) -> set[int]:
    textures = gltf.get("textures", [])
    out = set()
    for m in gltf.get("materials", []):
        t = (m.get("normalTexture") or {}).get("index")
        if t is not None and t < len(textures) and textures[t].get("source") is not None:
            out.add(textures[t]["source"])
    return out


def resize(img: Image.Image, px: int, normal: bool) -> Image.Image:
    w, h = img.size
    k = px / max(w, h)
    size = (max(1, round(w * k)), max(1, round(h * k)))
    if not normal:
        return img.resize(size, Image.Resampling.LANCZOS)
    a = np.asarray(img.convert("RGB"), np.float32) / 127.5 - 1.0
    ch = [np.asarray(Image.fromarray(a[..., i]).resize(size, Image.Resampling.BOX), np.float32) for i in range(3)]
    v = np.stack(ch, -1)
    v /= np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-6)
    return Image.fromarray(np.clip((v + 1.0) * 127.5 + 0.5, 0, 255).astype(np.uint8), "RGB")


def encode(img: Image.Image, mime: str) -> bytes:
    buf = io.BytesIO()
    if mime == "image/jpeg":
        img.convert("RGB").save(buf, "JPEG", quality=90, optimize=True)
    else:
        img.save(buf, "PNG", compress_level=6)
    return buf.getvalue()


def make_tier(gltf: dict, binary: bytes, decoded: dict[int, Image.Image], normals: set[int], px: int) -> tuple[dict, bytes]:
    views = gltf.get("bufferViews", [])
    replaced: dict[int, bytes] = {}
    for i, img in decoded.items():
        if max(img.size) <= px:
            continue
        mime = gltf["images"][i].get("mimeType", "image/png")
        replaced[gltf["images"][i]["bufferView"]] = encode(resize(img, px, i in normals), mime)
    out = json.loads(json.dumps(gltf))
    parts, pos = [], 0
    for vi, view in enumerate(views):
        if view.get("buffer", 0) != 0:
            continue
        chunk = replaced.get(vi)
        if chunk is None:
            start = view.get("byteOffset", 0)
            chunk = binary[start: start + view["byteLength"]]
        pad = (4 - pos % 4) % 4
        if pad:
            parts.append(b"\0" * pad)
            pos += pad
        out["bufferViews"][vi]["byteOffset"] = pos
        out["bufferViews"][vi]["byteLength"] = len(chunk)
        parts.append(chunk)
        pos += len(chunk)
    new_bin = b"".join(parts)
    if out.get("buffers"):
        out["buffers"][0]["byteLength"] = len(new_bin)
    return out, new_bin


def main() -> None:
    src, out_dir, sizes = Path(sys.argv[1]), Path(sys.argv[2]), sorted({int(x) for x in sys.argv[3:]}, reverse=True)
    out_dir.mkdir(parents=True, exist_ok=True)
    gltf, binary = read_glb(src)
    if len(gltf.get("buffers", [])) > 1 or any("uri" in b for b in gltf.get("buffers", [])):
        raise ValueError("only a self-contained GLB (one embedded buffer) is supported")
    decoded: dict[int, Image.Image] = {}
    total = 0
    for i, im in enumerate(gltf.get("images", [])):
        if "bufferView" not in im:
            continue                                    # an external / data-URI image: left as it is
        v = gltf["bufferViews"][im["bufferView"]]
        start = v.get("byteOffset", 0)
        img = Image.open(io.BytesIO(binary[start: start + v["byteLength"]]), formats=ALLOWED_FORMATS)
        if max(img.size) > MAX_SIDE:
            raise ValueError(f"image {i} is {img.size[0]}x{img.size[1]} — larger than {MAX_SIDE} px")
        total += img.size[0] * img.size[1]
        if total > MAX_TOTAL_PIXELS:                        # checked from the headers, before decoding this one
            raise ValueError(f"images of this GLB exceed {MAX_TOTAL_PIXELS // 1_000_000} M pixels together")
        img.load()
        decoded[i] = img
    max_px = max((max(img.size) for img in decoded.values()), default=0)
    normals = normal_images(gltf)
    tiers = []
    for px in sizes:
        if px >= max_px:
            continue
        g, b = make_tier(gltf, binary, decoded, normals, px)
        p = out_dir / f"model.q{px}.glb"
        write_glb(p, g, b)
        tiers.append({"px": px, "path": str(p), "bytes": p.stat().st_size})
    print(json.dumps({"ok": True, "max_px": max_px, "tiers": tiers}))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"}))
        sys.exit(1)
