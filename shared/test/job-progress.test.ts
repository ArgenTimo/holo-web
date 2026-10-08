import { describe, expect, it } from 'vitest';

import { jobFraction, jobStages } from '../src/job-progress';

const modelFromZip = { mode: 'normalize', sourceFormat: 'zip', targetFormats: ['glb', 'usdz', 'fbx'], entityType: 'models' } as const;

describe('jobStages', () => {
  it('lists a model upload from an archive in the order the converter runs it', () => {
    expect(jobStages(modelFromZip).map((s) => s.id)).toEqual([
      'download', 'unpack', 'normalize', 'upload', 'format:usdz', 'format:fbx', 'tiers', 'inspect', 'clips',
    ]);
  });

  it('has no unpack for a plain file, no clips for an animation, no Blender for a re-export', () => {
    expect(jobStages({ ...modelFromZip, sourceFormat: 'fbx', entityType: 'animations' }).map((s) => s.id)).toEqual([
      'download', 'normalize', 'upload', 'format:usdz', 'format:fbx', 'inspect',
    ]);
    // a model re-export makes its quality tiers again (decision 0038)
    expect(jobStages({ ...modelFromZip, mode: 'regenerate_outputs' }).map((s) => s.id)).toEqual([
      'download', 'upload', 'format:usdz', 'format:fbx', 'tiers', 'inspect',
    ]);
  });

  it('cuts a clip with extract', () => {
    expect(jobStages({ ...modelFromZip, mode: 'extract_clip', targetFormats: ['glb'], entityType: 'animations' }).map((s) => s.id))
      .toEqual(['download', 'extract', 'upload', 'inspect']);
  });
});

describe('jobFraction', () => {
  const stages = jobStages(modelFromZip);

  it('is 0 before the first stage and grows stage by stage', () => {
    expect(jobFraction(stages, null)).toBe(0);
    let last = -1;
    for (const stage of stages) {
      const f = jobFraction(stages, stage.id, 0);
      expect(f).toBeGreaterThan(last);
      last = f;
    }
    expect(last).toBeLessThan(1);
  });

  it('creeps inside a stage but never reaches the next one', () => {
    const start = jobFraction(stages, 'normalize', 0);
    const later = jobFraction(stages, 'normalize', 30, 10);
    const forever = jobFraction(stages, 'normalize', 1e6, 10);
    const next = jobFraction(stages, 'upload', 0);
    expect(later).toBeGreaterThan(start);
    expect(forever).toBeLessThan(next);
  });

  it('is 0 for a stage this job does not have', () => {
    expect(jobFraction(stages, 'extract')).toBe(0);
  });
});
