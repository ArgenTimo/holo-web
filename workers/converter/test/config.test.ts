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

describe('the worker’s OUTPUT_FORMATS (decision 0022)', () => {
  it('switches usdz off unless the flag says otherwise', () => {
    const config = loadConverterConfig({ OUTPUT_FORMATS: 'glb,usdz' });
    expect(config.outputFormats).toEqual(['glb']);
    expect(config.disabledFormats).toEqual(['usdz']);
  });

  it('produces usdz only behind the flag', () => {
    const config = loadConverterConfig({ OUTPUT_FORMATS: 'glb,usdz', HOLO_ENABLE_UNVERIFIED_USDZ: '1' });
    expect(config.outputFormats).toEqual(['glb', 'usdz']);
  });
});

describe('formatsDisagreeWithFunctions', () => {
  it('lets the worker start when both read the same set', async () => {
    const path = await functionsEnv('# GENERATED\nPUBLIC_BASE_URL=http://x\nOUTPUT_FORMATS=glb\n');
    expect(formatsDisagreeWithFunctions({ outputFormats: ['glb'] }, path)).toBeNull();
  });

  it('refuses to start when the functions were given another set, and says what to do', async () => {
    const path = await functionsEnv('OUTPUT_FORMATS=glb,usdz\nHOLO_ENABLE_UNVERIFIED_USDZ=1\n');
    const reason = formatsDisagreeWithFunctions({ outputFormats: ['glb'] }, path);
    expect(reason).toContain('glb,usdz');
    expect(reason).toContain('npm run dev');
  });

  // Both sides apply the same rule, so usdz switched off on both is agreement.
  it('agrees when both sides dropped usdz the same way', async () => {
    const path = await functionsEnv('OUTPUT_FORMATS=glb,usdz\n');
    expect(formatsDisagreeWithFunctions({ outputFormats: ['glb'] }, path)).toBeNull();
  });

  it('has nothing to compare with outside a local stand', () => {
    expect(formatsDisagreeWithFunctions({ outputFormats: ['glb'] }, join(dir, 'absent'))).toBeNull();
  });
});

describe('jobFormatsDisagree', () => {
  it('runs a job queued with the worker’s own set', () => {
    expect(jobFormatsDisagree(['glb'], { outputFormats: ['glb'] })).toBeNull();
  });

  it('refuses a job queued under a set the worker was not started with', () => {
    expect(jobFormatsDisagree(['glb', 'usdz'], { outputFormats: ['glb'] })).toContain('перезапуска');
  });
});
