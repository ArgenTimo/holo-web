/**
 * The rules in `firestore.rules` (07 §7.1).
 *
 * These run against the Firestore emulator through
 * `@firebase/rules-unit-testing`, which is the only way to test rules honestly
 * — the rules language is not JavaScript and cannot be reasoned about from the
 * source.
 *
 * Requires the emulators: `npm run dev` (or `npm run emulators`) in another
 * terminal. Without them the suite is skipped rather than failed, so a unit-test
 * run on a laptop with nothing started does not look like a broken build.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { EMULATOR_PORTS } from '@holo/shared';

/**
 * A project id of its own, NOT `demo-holo-web`.
 *
 * `clearFirestore()` wipes the whole project between tests. Pointed at the dev
 * project it deletes the operator's rigs, models and catalog counter — running
 * the suite would silently undo an afternoon's work. The emulator keeps
 * projects separate, so the rules can be exercised without touching them.
 */
const RULES_TEST_PROJECT = 'demo-holo-web-rules';

const RULES_PATH = resolve(__dirname, '../../../firestore.rules');

async function emulatorRunning(): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${EMULATOR_PORTS.firestore}/`, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok || response.status < 500;
  } catch {
    return false;
  }
}

const running = await emulatorRunning();

describe.skipIf(!running)('firestore.rules', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: RULES_TEST_PROJECT,
      firestore: {
        rules: readFileSync(RULES_PATH, 'utf8'),
        host: '127.0.0.1',
        port: EMULATOR_PORTS.firestore,
      },
    });
  });

  afterAll(async () => {
    await env?.cleanup();
  });

  beforeEach(async () => {
    await env.clearFirestore();
  });

  const anonymous = () => env.unauthenticatedContext().firestore();
  const operator = () => env.authenticatedContext('operator-uid').firestore();

  describe('an unauthenticated client', () => {
    it.each(['rigs', 'models', 'animations'])('cannot write to %s', async (collection) => {
      await assertFails(setDoc(doc(anonymous(), collection, 'x'), { name: 'nope' }));
    });

    it.each(['rigs', 'models', 'animations', 'conversionJobs', 'effectPresets'])('cannot read %s', async (collection) => {
      await assertFails(getDoc(doc(anonymous(), collection, 'x')));
    });

    it('cannot read the catalog counter', async () => {
      await assertFails(getDoc(doc(anonymous(), 'meta', 'catalog')));
    });

    it('cannot write anywhere else either', async () => {
      await assertFails(setDoc(doc(anonymous(), 'whatever', 'x'), { a: 1 }));
    });
  });

  describe('the operator', () => {
    it.each(['rigs', 'models', 'animations'])('can read and write %s', async (collection) => {
      await assertSucceeds(setDoc(doc(operator(), collection, 'x'), { name: 'ok' }));
      await assertSucceeds(getDoc(doc(operator(), collection, 'x')));
    });

    it('can read the catalog counter, to show what the phone sees (06 §6.4)', async () => {
      await env.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'meta', 'catalog'), { version: 7 });
      });

      const snapshot = await assertSucceeds(getDoc(doc(operator(), 'meta', 'catalog')));
      expect(snapshot.data()).toEqual({ version: 7 });
    });

    // The counter changes only inside the publish transaction, which runs with
    // admin privileges. A client that could bump it could make every phone
    // re-download the catalog, or hide a change by not bumping it.
    it('cannot write the catalog counter', async () => {
      await assertFails(setDoc(doc(operator(), 'meta', 'catalog'), { version: 99 }));
    });

    // 06 §6.4: the console shows each job's state and log as it happens.
    it('can read conversion jobs', async () => {
      await env.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'conversionJobs', 'job_x'), { status: 'running' });
      });

      await assertSucceeds(getDoc(doc(operator(), 'conversionJobs', 'job_x')));
    });

    // A client that could write a job could claim it, fail it, or queue work
    // under formats the functions never asked for.
    it('cannot write conversion jobs', async () => {
      await assertFails(setDoc(doc(operator(), 'conversionJobs', 'job_x'), { status: 'queued' }));
    });

    // Decision 0026: the model page lists which animations were approved or
    // rejected for the model.
    it('can read animation reviews', async () => {
      await env.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'animationReviews', 'mdl_x__anim_y'), { verdict: 'approved' });
      });

      await assertSucceeds(getDoc(doc(operator(), 'animationReviews', 'mdl_x__anim_y')));
    });

    // An approval changes what the API serves; only the callable, which bumps
    // the catalog version with it, may write one.
    it('cannot write animation reviews', async () => {
      await assertFails(
        setDoc(doc(operator(), 'animationReviews', 'mdl_x__anim_y'), { verdict: 'approved' }),
      );
    });

    // Decision 0027: the console reads what the converter found.
    it('can read effect tracks', async () => {
      await env.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'effectTracks', 'mdl_x__anim_y'), { peak: 1 });
      });

      await assertSucceeds(getDoc(doc(operator(), 'effectTracks', 'mdl_x__anim_y')));
    });

    // A track decides where the app hides the model; a client that could write
    // one could hide any part of it, and around the catalog version.
    it('cannot write effect tracks', async () => {
      await assertFails(setDoc(doc(operator(), 'effectTracks', 'mdl_x__anim_y'), { track: '{}' }));
    });

    it('cannot write contact points', async () => {
      await assertFails(setDoc(doc(operator(), 'contactPoints', 'mdl_x'), { points: '{}' }));
    });

    // Decision 0034: the console and the studio list the presets.
    it('can read effect presets', async () => {
      await env.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'effectPresets', 'fxp_x'), { name: 'Сборка', inUi: true });
      });

      await assertSucceeds(getDoc(doc(operator(), 'effectPresets', 'fxp_x')));
    });

    // A preset in the UI is in the catalog: only the callables, which bump
    // the catalog version with it and check the definition, write one.
    it('cannot write effect presets', async () => {
      await assertFails(setDoc(doc(operator(), 'effectPresets', 'fxp_x'), { name: 'Сборка', inUi: true }));
    });

    // The audit trail is the only record of what the phone was served when.
    it('cannot write the audit trail', async () => {
      await assertFails(
        setDoc(doc(operator(), 'audit', 'x'), { action: 'publish', entityId: 'mdl_x' }),
      );
    });

    it('cannot write an unknown collection', async () => {
      await assertFails(setDoc(doc(operator(), 'secrets', 'x'), { a: 1 }));
    });
  });
});

describe.skipIf(running)('firestore.rules (skipped)', () => {
  it('needs the emulators; start them with `npm run dev`', () => {
    expect(running).toBe(false);
  });
});
