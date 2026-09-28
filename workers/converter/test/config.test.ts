/**
 * T5 — the functions and the worker read OUTPUT_FORMATS separately; when they
 * disagree, the worker refuses to start or to run the job, and says why.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { formatsDisagreeWithFunctions, jobFormatsDisagree, loadConverterConfig } from '../src/config';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'holo-config-test-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function functionsEnv(body: string): Promise<string> {
  const path = join(dir, '.env');
  await writeFile(path, body);
  return path;
}

describe('the worker’s OUTPUT_FORMATS (decision 0023)', () => {
  it('produces what OUTPUT_FORMATS lists, usdz included', () => {
    expect(loadConverterConfig({ OUTPUT_FORMATS: 'glb,usdz' }).outputFormats).toEqual(['glb', 'usdz']);
  });

  it('produces every format when OUTPUT_FORMATS is unset', () => {
    expect(loadConverterConfig({}).outputFormats).toEqual(['glb', 'usdz', 'fbx', 'obj']);
  });
});

describe('formatsDisagreeWithFunctions', () => {
  it('lets the worker start when both read the same set', async () => {
    const path = await functionsEnv('# GENERATED\nPUBLIC_BASE_URL=http://x\nOUTPUT_FORMATS=glb\n');
    expect(formatsDisagreeWithFunctions({ outputFormats: ['glb'] }, path)).toBeNull();
  });

  it('refuses to start when the functions were given another set, and says what to do', async () => {
    const path = await functionsEnv('OUTPUT_FORMATS=glb,usdz\n');
    const reason = formatsDisagreeWithFunctions({ outputFormats: ['glb'] }, path);
    expect(reason).toContain('glb,usdz');
    expect(reason).toContain('npm run dev');
  });

  // Both sides apply the same default, so an unset value is agreement.
  it('agrees when both sides fell back to the default', async () => {
    const path = await functionsEnv('OUTPUT_FORMATS=\n');
    expect(
      formatsDisagreeWithFunctions({ outputFormats: ['glb', 'usdz', 'fbx', 'obj'] }, path),
    ).toBeNull();
  });

  it('has nothing to compare with outside a local stand', () => {
    expect(formatsDisagreeWithFunctions({ outputFormats: ['glb'] }, join(dir, 'absent'))).toBeNull();
  });
});

describe('jobFormatsDisagree', () => {
  it('runs a job queued with the worker’s own set', () => {
    expect(jobFormatsDisagree('models', ['glb'], { outputFormats: ['glb'] })).toBeNull();
  });

  it('refuses a job queued under a set the worker was not started with', () => {
    expect(jobFormatsDisagree('models', ['glb', 'usdz'], { outputFormats: ['glb'] })).toContain('перезапуска');
  });

  // The functions queue an animation without obj (FORMATS_BY_KIND); that is
  // the worker's own set for an animation, not a disagreement.
  it('runs an animation job queued without obj', () => {
    const all = { outputFormats: ['glb', 'usdz', 'fbx', 'obj'] as const };
    expect(jobFormatsDisagree('animations', ['glb', 'usdz', 'fbx'], { outputFormats: [...all.outputFormats] })).toBeNull();
    expect(jobFormatsDisagree('models', ['glb', 'usdz', 'fbx'], { outputFormats: [...all.outputFormats] })).toContain('перезапуска');
  });
});
