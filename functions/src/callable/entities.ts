/**
 * Editing and deleting a record (06 §6.1, 03 §3.3).
 *
 * Callables rather than direct client writes, because two of these have to be
 * checked server-side and `firestore.rules` cannot express either:
 *
 *   - `capabilities` is a closed registry, and 03 §3.6 says the server rejects
 *     an unknown id on write. A typo is a silent behaviour difference on the
 *     device, so it has to fail where it is typed.
 *   - deletion is allowed only for something never published (03 §3.3), and
 *     that depends on the record's own history.
 */

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';

import {
  UnknownCapabilityError,
  assertKnownCapabilities,
  isValidCommand,
  recheckBones,
  type AnimationCategory,
  type AnimationDoc,
  type EntityKind,
  type ModelDoc,
  type RigDoc,
} from '@holo/shared';

import { collectionFor } from '../lib/collections';

function requireOperator(auth: { uid: string } | undefined): string {
  if (!auth?.uid) throw new HttpsError('unauthenticated', 'Требуется вход оператора.');
  return auth.uid;
}

const CATEGORIES: AnimationCategory[] = [
  'idle',
  'locomotion',
  'pose',
  'gesture',
  'interaction',
];

interface SaveEntityRequest {
  kind: EntityKind;
  entityId: string;
  name?: string;
  rigId?: string | null;
  minAppVersion?: string;
  /** Models only. */
  capabilities?: string[];
  defaultAnimationId?: string | null;
  tags?: string[];
  /** Animations only. */
  command?: string;
  category?: AnimationCategory;
  loop?: boolean;
  /** Models: height to scale to, in metres; `null` for automatic (normalize.py). */
  targetHeightM?: number | null;
  /** Models: keep the file's own scale. */
  keepFileScale?: boolean;
  /** Models: the basic rig for a mesh without a skeleton (autorig.py). */
  autoRig?: boolean;
  /** Pinned in the library (decision 0025). */
  favorite?: boolean;
}

export const saveEntity = onCall<SaveEntityRequest>({ timeoutSeconds: 60 }, async (request) => {
  requireOperator(request.auth);

  const data = request.data ?? ({} as SaveEntityRequest);
  const { kind, entityId } = data;
  if (!kind || !entityId) throw new HttpsError('invalid-argument', 'Нужны kind и entityId.');

  const db = getFirestore();
  const ref = db.collection(collectionFor(kind)).doc(entityId);
  const snapshot = await ref.get();
  if (!snapshot.exists) throw new HttpsError('not-found', `Нет такой записи: ${entityId}`);

  const update: Record<string, unknown> = { updatedAt: Timestamp.now() };

  if (data.name !== undefined) {
    const name = data.name.trim();
    if (name === '') throw new HttpsError('invalid-argument', 'Название не может быть пустым.');
    update['name'] = name;
  }

  if (data.rigId !== undefined) {
    let rig: RigDoc | null = null;
    if (data.rigId !== null) {
      const rigSnapshot = await db.collection('rigs').doc(data.rigId).get();
      if (!rigSnapshot.exists) throw new HttpsError('invalid-argument', `Нет такого рига: ${data.rigId}`);
      rig = { ...(rigSnapshot.data() as RigDoc), id: rigSnapshot.id };
    }
    update['rigId'] = data.rigId;
    // The file's bones against the rig it now has (04 §4.6): the converter
    // checked them against the rig the record had then, usually none.
    const current = snapshot.data() as ModelDoc | AnimationDoc;
    update['validation'] = recheckBones(
      current.validation,
      kind,
      rig,
      current.metadata?.boneNames ?? null,
      update['updatedAt'] as Timestamp,
    );
  }

  if (data.favorite !== undefined) update['favorite'] = data.favorite === true;

  if (data.minAppVersion !== undefined) {
    if (!/^\d+\.\d+\.\d+$/.test(data.minAppVersion)) {
      throw new HttpsError(
        'invalid-argument',
        `min_app_version должен быть вида 1.2.3, получено «${data.minAppVersion}».`,
      );
    }
    update['minAppVersion'] = data.minAppVersion;
  }

  if (kind === 'models') {
    if (data.targetHeightM !== undefined) {
      if (data.targetHeightM !== null && !(data.targetHeightM >= 0.05 && data.targetHeightM <= 20)) {
        throw new HttpsError('invalid-argument', 'Рост — от 0.05 до 20 м, или пусто для автоматического.');
      }
      update['targetHeightM'] = data.targetHeightM;
    }
    if (data.keepFileScale !== undefined) update['keepFileScale'] = data.keepFileScale === true;
    if (data.autoRig !== undefined) update['autoRig'] = data.autoRig === true;

    if (data.capabilities !== undefined) {
      try {
        // 03 §3.6 — the registry is closed on write.
        assertKnownCapabilities(data.capabilities);
      } catch (error) {
        if (error instanceof UnknownCapabilityError) {
          throw new HttpsError('invalid-argument', error.message);
        }
        throw error;
      }
      update['capabilities'] = [...new Set(data.capabilities)];
    }

    if (data.defaultAnimationId !== undefined) {
      if (data.defaultAnimationId !== null) {
        const animation = await db.collection('animations').doc(data.defaultAnimationId).get();
        if (!animation.exists) {
          throw new HttpsError('invalid-argument', 'Нет такой анимации.');
        }
        const model = snapshot.data() as ModelDoc;
        // Playing an animation on a model with a different rig is not a
        // preview, it is a guess (04 §4.6).
        if (animation.get('rigId') !== model.rigId) {
          throw new HttpsError(
            'invalid-argument',
            'Анимация по умолчанию должна быть на том же риге, что и модель.',
          );
        }
      }
      update['defaultAnimationId'] = data.defaultAnimationId;
    }

    if (data.tags !== undefined) {
      update['tags'] = [...new Set(data.tags.map((tag) => tag.trim()).filter(Boolean))];
    }
  }

  if (kind === 'animations') {
    if (data.command !== undefined) {
      const command = data.command.trim();
      // Empty is allowed on a draft — publish is what requires one (04 §4.5) —
      // but a malformed one never is: the app maps its UI through this string.
      if (command !== '' && !isValidCommand(command)) {
        throw new HttpsError(
          'invalid-argument',
          `Команда «${command}» не подходит: строчные латинские буквы, цифры и подчёркивания, 2–41 символ.`,
        );
      }
      update['command'] = command;
    }

    if (data.category !== undefined) {
      if (!CATEGORIES.includes(data.category)) {
        throw new HttpsError('invalid-argument', `Неизвестная категория: ${data.category}`);
      }
      update['category'] = data.category;
    }

    if (data.loop !== undefined) update['loop'] = data.loop === true;
  }

  await ref.update(update);

  return { saved: Object.keys(update).filter((key) => key !== 'updatedAt') };
});

interface DeleteEntityRequest {
  kind: EntityKind;
  entityId: string;
}

/**
 * 03 §3.3 — "Delete is allowed only for entities that were never published."
 *
 * Something that has been published has files a phone may hold a URL to, and
 * those files are never deleted (00 rule 2). Unpublish is the operation for
 * that; delete is for a draft that turned out to be a mistake.
 */
export const deleteEntity = onCall<DeleteEntityRequest>(
  { timeoutSeconds: 60 },
  async (request) => {
    requireOperator(request.auth);

    const { kind, entityId } = request.data ?? {};
    if (!kind || !entityId) throw new HttpsError('invalid-argument', 'Нужны kind и entityId.');

    const db = getFirestore();
    const ref = db.collection(collectionFor(kind)).doc(entityId);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw new HttpsError('not-found', `Нет такой записи: ${entityId}`);

    const doc = snapshot.data() as ModelDoc & AnimationDoc;

    if (doc.version > 0 || doc.status !== 'draft' || doc.publishedFiles) {
      throw new HttpsError(
        'failed-precondition',
        'Удалять можно только то, что никогда не публиковалось. Снимите с публикации — файлы при этом сохранятся.',
      );
    }

    // A model that is some animation's default would leave a dangling id.
    if (kind === 'models') {
      const usingIt = await db
        .collection('models')
        .where('defaultAnimationId', '==', entityId)
        .limit(1)
        .get();
      if (!usingIt.empty) {
        throw new HttpsError('failed-precondition', 'Запись используется как анимация по умолчанию.');
      }
    }

    // A model takes the animations extracted from its clips (11 §11.7) with
    // it — drafts only; one ever published stays, unlinked.
    const batch = db.batch();
    let linkedAnimations = 0;
    if (kind === 'models') {
      const linked = await db.collection('animations').where('sourceModelId', '==', entityId).get();
      for (const animation of linked.docs) {
        const data = animation.data() as AnimationDoc;
        // Other models carried the same clip (decision 0032): it stays theirs.
        const others = (data.alsoInModelIds ?? []).filter((id) => id !== entityId);
        if (others.length > 0) {
          batch.update(animation.ref, { sourceModelId: others[0], alsoInModelIds: others.slice(1) });
          continue;
        }
        if (data.version === 0 && data.status === 'draft' && !data.publishedFiles) {
          batch.delete(animation.ref);
          linkedAnimations += 1;
        } else {
          batch.update(animation.ref, { sourceModelId: null });
        }
      }
    }

    // A clip this model only carried loses the link, not the clip.
    if (kind === 'models') {
      const carried = await db.collection('animations').where('alsoInModelIds', 'array-contains', entityId).get();
      for (const animation of carried.docs) {
        batch.update(animation.ref, { alsoInModelIds: FieldValue.arrayRemove(entityId) });
      }
    }

    // Draft files in Storage are left alone: they cost nothing locally, and
    // deleting them is the kind of thing that turns a misclick into a loss.
    batch.delete(ref);
    await batch.commit();

    return { deleted: entityId, linkedAnimations };
  },
);
