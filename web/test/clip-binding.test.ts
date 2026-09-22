/**
 * 06 §6.2 — "Show a visible warning when a clip plays but moves nothing."
 *
 * This is the symptom of the bone-name mismatch `04` §4.6 exists to prevent.
 * It is silent at runtime: the timeline advances, the mixer reports no error,
 * and nothing on screen changes. If the viewer does not say it, nobody finds
 * out until the phone.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { describeBinding, reportClipBinding } from '../src/viewer/clip-binding';

/** A skeleton-shaped object tree, which is all `findNode` looks at. */
function aModel(boneNames: string[]): THREE.Object3D {
  const root = new THREE.Object3D();
  root.name = 'Armature';
  let parent = root;
  for (const name of boneNames) {
    const bone = new THREE.Bone();
    bone.name = name;
    parent.add(bone);
    parent = bone;
  }
  return root;
}

/** A clip whose tracks target the given node names, as a glTF clip does. */
function aClip(targets: string[], name = 'sit'): THREE.AnimationClip {
  const tracks = targets.map(
    (target) =>
      new THREE.VectorKeyframeTrack(
        `${target}.position`,
        [0, 1],
        [0, 0, 0, 0, 0.1, 0],
      ),
  );
  return new THREE.AnimationClip(name, 1, tracks);
}

describe('reportClipBinding', () => {
  it('reports every track bound when the names match', () => {
    const report = reportClipBinding(aModel(['Hips', 'Spine', 'Head']), aClip(['Hips', 'Spine']));

    expect(report).toEqual({ totalTracks: 2, boundTracks: 2, unboundTargets: [] });
  });

  // The whole point: bones named by a different tool and the clip silently
  // does nothing. (GLTFLoader sanitises node names, so a real Mixamo rig
  // arrives as `mixamorigHips`, not `mixamorig:Hips`.)
  it('reports nothing bound when every bone was renamed', () => {
    const report = reportClipBinding(
      aModel(['Hips', 'Spine', 'Head']),
      aClip(['mixamorigHips', 'mixamorigSpine']),
    );

    expect(report.boundTracks).toBe(0);
    expect(report.unboundTargets).toEqual(['mixamorigHips', 'mixamorigSpine']);
  });

  // `THREE.PropertyBinding.findNode` answers with the root for a name it could
  // not parse, so "did it return something" would count this as bound.
  it('does not count a track whose node name resolves to the root', () => {
    const clip = new THREE.AnimationClip('t', 1, [
      new THREE.VectorKeyframeTrack('.position', [0, 1], [0, 0, 0, 0, 1, 0]),
    ]);

    const report = reportClipBinding(aModel(['Hips']), clip);

    expect(report.boundTracks).toBe(0);
    expect(report.unboundTargets).toHaveLength(1);
  });

  it('counts a track that names the root itself', () => {
    const clip = new THREE.AnimationClip('t', 1, [
      new THREE.VectorKeyframeTrack('Armature.position', [0, 1], [0, 0, 0, 0, 1, 0]),
    ]);

    expect(reportClipBinding(aModel(['Hips']), clip).boundTracks).toBe(1);
  });

  it('reports a partial match', () => {
    const report = reportClipBinding(
      aModel(['Hips', 'Spine']),
      aClip(['Hips', 'Spine', 'Tail_01']),
    );

    expect(report.boundTracks).toBe(2);
    expect(report.unboundTargets).toEqual(['Tail_01']);
  });

  it('lists an unbound target once, however many tracks point at it', () => {
    const clip = new THREE.AnimationClip('t', 1, [
      new THREE.VectorKeyframeTrack('Ghost.position', [0, 1], [0, 0, 0, 0, 1, 0]),
      new THREE.VectorKeyframeTrack('Ghost.scale', [0, 1], [1, 1, 1, 1, 1, 1]),
    ]);

    expect(reportClipBinding(aModel(['Hips']), clip).unboundTargets).toEqual(['Ghost']);
  });

  it('handles a clip with no tracks at all', () => {
    const report = reportClipBinding(aModel(['Hips']), new THREE.AnimationClip('empty', 0, []));

    expect(report).toEqual({ totalTracks: 0, boundTracks: 0, unboundTargets: [] });
  });
});

describe('describeBinding', () => {
  it('says nothing when everything bound', () => {
    expect(describeBinding({ totalTracks: 3, boundTracks: 3, unboundTargets: [] })).toBeNull();
  });

  // The message has to name the bones: "it does not work" is not actionable,
  // "Head is not in this model" is.
  it('names the bones that found nothing when the clip is inert', () => {
    const message = describeBinding({
      totalTracks: 2,
      boundTracks: 0,
      unboundTargets: ['mixamorig:Hips', 'mixamorig:Spine'],
    });

    expect(message).toContain('не двигает ничего');
    expect(message).toContain('mixamorig:Hips');
  });

  it('warns about a partial match without calling it inert', () => {
    const message = describeBinding({ totalTracks: 5, boundTracks: 4, unboundTargets: ['Tail'] });

    expect(message).toContain('4 из 5');
    expect(message).toContain('Tail');
    expect(message).not.toContain('не двигает ничего');
  });

  it('does not print sixty bone names into the warning', () => {
    const many = Array.from({ length: 58 }, (_, i) => `Bone_${i}`);
    const message = describeBinding({ totalTracks: 58, boundTracks: 0, unboundTargets: many });

    expect(message).toContain('и ещё 52');
    expect(message).not.toContain('Bone_57');
  });

  it('reports an empty clip rather than staying silent', () => {
    expect(describeBinding({ totalTracks: 0, boundTracks: 0, unboundTargets: [] })).toContain(
      'нет ни одной дорожки',
    );
  });
});
