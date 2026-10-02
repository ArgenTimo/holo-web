/**
 * A clip's content hash, read straight from a GLB (decision 0032).
 *
 * SHA-256 over every byte of the clip's animation data, in a fixed order: for
 * each channel, sorted by target, the target node's name, the animated
 * property, the interpolation, then the keyframe times and values exactly as
 * stored. The clip's own name is left out: «mixamo.com» in one file is
 * «Idle» in another, and it is the same motion.
 *
 * Computed from a model's canonical GLB before its clips are extracted, so a
 * clip the library already has costs no record and no Blender run.
 */

import { createHash } from 'node:crypto';

import { NodeIO, type Animation, type Document } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';

export const CLIP_HASH_ALGORITHM = 'clip-sha256-v1';

function bytesOf(array: ArrayLike<number> & { buffer: ArrayBufferLike; byteOffset: number; byteLength: number }): Uint8Array {
  return new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
}

export function clipHash(animation: Animation): string {
  const channels = animation
    .listChannels()
    .map((channel) => {
      const sampler = channel.getSampler();
      return {
        key: `${channel.getTargetNode()?.getName() ?? ''}\u0000${channel.getTargetPath() ?? ''}`,
        interpolation: sampler?.getInterpolation() ?? 'LINEAR',
        input: sampler?.getInput()?.getArray() ?? null,
        output: sampler?.getOutput()?.getArray() ?? null,
      };
    })
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const hash = createHash('sha256');
  hash.update(CLIP_HASH_ALGORITHM);
  for (const channel of channels) {
    hash.update('\u0001');
    hash.update(channel.key);
    hash.update('\u0000');
    hash.update(channel.interpolation);
    for (const array of [channel.input, channel.output]) {
      hash.update('\u0002');
      if (array) {
        hash.update(array.constructor.name);
        hash.update(bytesOf(array));
      }
    }
  }
  return `sha256:${hash.digest('hex')}`;
}

/** Every clip of a document, by name. */
export function clipHashes(document: Document): Map<string, string> {
  return new Map(
    document
      .getRoot()
      .listAnimations()
      .map((animation) => [animation.getName(), clipHash(animation)] as const),
  );
}

/** Every clip of a GLB, by name; empty when it does not parse. */
export async function clipHashesOfGlb(bytes: Uint8Array): Promise<Map<string, string>> {
  try {
    return clipHashes(await new NodeIO().registerExtensions(KHRONOS_EXTENSIONS).readBinary(bytes));
  } catch {
    return new Map();
  }
}
