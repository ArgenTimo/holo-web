/**
 * Whether a clip actually moves anything (06 §6.2).
 *
 * This is the symptom of the bone-name mismatch `04` §4.6 exists to prevent:
 * the clip plays, the timeline advances, and nothing on screen changes. It is
 * silent at runtime and on the phone, so the viewer has to say it out loud.
 */

import * as THREE from 'three';

export interface ClipBindingReport {
  totalTracks: number;
  boundTracks: number;
  /** Track target names that resolve to nothing in this model. */
  unboundTargets: string[];
}

/**
 * @param root the object the clip would be applied to.
 *
 * `PropertyBinding.findNode` is what `AnimationMixer` itself uses to resolve a
 * track, so asking it is asking the same question the player will ask.
 */
export function reportClipBinding(
  root: THREE.Object3D,
  clip: THREE.AnimationClip,
): ClipBindingReport {
  const unbound = new Set<string>();
  let bound = 0;

  for (const track of clip.tracks) {
    const parsed = THREE.PropertyBinding.parseTrackName(track.name);
    const nodeName = parsed.nodeName ?? '';

    // `findNode` returns the ROOT for an empty or unrecognised node name, so
    // asking only "did it return something" counts a track that resolved to
    // nothing as bound — and hides exactly the mismatch being looked for.
    // A track is bound only when it found the node it actually named.
    // One test, not two: `findNode` answers with the ROOT for an empty or
    // unrecognised node name, so a track is bound only when what came back is
    // the node it actually named. Guarding the empty name separately as well
    // would mean neither guard could be shown to matter on its own.
    const node = THREE.PropertyBinding.findNode(root, nodeName) as
      | { name?: string; uuid?: string }
      | null
      | undefined;
    const matched = !!node && (node.name === nodeName || node.uuid === nodeName);

    if (matched) bound += 1;
    else unbound.add(nodeName === '' ? track.name : nodeName);
  }

  return {
    totalTracks: clip.tracks.length,
    boundTracks: bound,
    unboundTargets: [...unbound],
  };
}

export function describeBinding(report: ClipBindingReport): string | null {
  if (report.totalTracks === 0) return 'В клипе нет ни одной дорожки.';

  if (report.boundTracks === 0) {
    return (
      'Клип играет, но не двигает ничего: ни одна кость не совпала. ' +
      `Не найдены: ${report.unboundTargets.slice(0, 6).join(', ')}` +
      (report.unboundTargets.length > 6 ? ` и ещё ${report.unboundTargets.length - 6}` : '') +
      '.'
    );
  }

  if (report.unboundTargets.length > 0) {
    return (
      `${report.boundTracks} из ${report.totalTracks} дорожек нашли кость. ` +
      `Без цели: ${report.unboundTargets.slice(0, 6).join(', ')}.`
    );
  }

  return null;
}
