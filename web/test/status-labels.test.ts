/**
 * «Ожидает проверки» must mean something is actually on its way.
 */
import { describe, expect, it } from 'vitest';

import type { Validation } from '@holo/shared';

import { validationLabel } from '../src/lib/status-labels';

const at = { toDate: () => new Date(0), toMillis: () => 0 };
const pending: Validation = { status: 'pending', issues: [], checkedAt: at };

describe('validationLabel', () => {
  it('says the record is waiting while its file is being converted', () => {
    expect(validationLabel(pending, true)).toBe('ожидает проверки');
  });

  // The tab was closed mid-upload: nothing will ever arrive.
  it('does not say «ожидает» for a draft whose file never arrived', () => {
    expect(validationLabel(pending, false)).toBe('файл не загружен');
  });

  it('reports a failed conversion as errors, file or not', () => {
    const failed: Validation = {
      status: 'error',
      issues: [{ code: 'CONVERSION_FAILED', severity: 'error', message: 'x' }],
      checkedAt: at,
    };
    expect(validationLabel(failed, true)).toBe('ошибки');
  });
});
