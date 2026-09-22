/**
 * A callable's rejection carries the server's message — except when it does
 * not, and then it carries a code that means nothing to an operator.
 */
import { describe, expect, it } from 'vitest';

import { describeCallableError } from '../src/lib/errors';

describe('describeCallableError', () => {
  it('passes the server’s own message through', () => {
    expect(
      describeCallableError({
        code: 'functions/failed-precondition',
        message: 'Не хватает формата usdz. Нажмите «Перегенерировать выходные форматы».',
      }),
    ).toContain('usdz');
  });

  // The SDK rejects with a bare code when the server supplied no message.
  it.each([
    ['functions/unauthenticated', 'internal', 'Сессия истекла'],
    ['functions/unavailable', 'unavailable', 'npm run dev'],
    ['functions/not-found', 'not-found', 'не найдена'],
  ])('turns %s into something actionable', (code, message, expected) => {
    expect(describeCallableError({ code, message })).toContain(expected);
  });

  it('falls back rather than showing a code', () => {
    const result = describeCallableError({ code: 'functions/unknown', message: 'internal' });

    expect(result).toBe('Не удалось выполнить операцию.');
    expect(result).not.toContain('internal');
  });

  it('survives something that is not an error at all', () => {
    expect(describeCallableError(undefined)).toBe('Не удалось выполнить операцию.');
    expect(describeCallableError('boom')).toBe('Не удалось выполнить операцию.');
  });
});
