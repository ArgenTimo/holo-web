/**
 * What a record's check badge says (06 §6.1).
 *
 * «Ожидает проверки» is only true while something is on its way. A draft whose
 * file never arrived — the tab was closed mid-upload — is waiting for nothing,
 * and saying otherwise is a claim about the state that is false.
 */

import type { Validation } from '@holo/shared';

const VALIDATION_LABELS: Record<Validation['status'], string> = {
  ok: 'проверено',
  warn: 'замечания',
  error: 'ошибки',
  pending: 'ожидает проверки',
};

export function validationLabel(validation: Validation, hasSource: boolean): string {
  if (validation.status === 'pending' && !hasSource) return 'файл не загружен';
  return VALIDATION_LABELS[validation.status];
}
