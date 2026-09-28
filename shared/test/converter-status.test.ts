import { describe, expect, it } from 'vitest';

import {
  CONVERTER_SILENT_AFTER_S,
  converterHealth,
  type ConverterStatusDoc,
} from '../src/converter-status';

const NOW = 1_800_000_000_000;
const at = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) });

function status(overrides: Partial<ConverterStatusDoc> = {}): ConverterStatusDoc {
  return {
    workerId: 'w1',
    blenderVersion: '5.2.2 LTS',
    outputFormats: ['glb'],
    startedAt: at(NOW - 60_000),
    heartbeatAt: at(NOW - 5_000),
    staleReason: null,
    ...overrides,
  };
}

describe('converterHealth', () => {
  it('is ok for a worker that beat recently and runs current code', () => {
    expect(converterHealth(status(), NOW)).toEqual({ state: 'ok' });
  });

  // The 2026-09-28 failure: rebuilt under a running worker.
  it('passes on why a worker stopped taking jobs', () => {
    const health = converterHealth(status({ staleReason: 'код изменился — перезапустите' }), NOW);
    expect(health).toEqual({ state: 'stale', message: 'код изменился — перезапустите' });
  });

  it('calls a worker that stopped beating silent, and says for how long', () => {
    const health = converterHealth(
      status({ heartbeatAt: at(NOW - (CONVERTER_SILENT_AFTER_S + 15) * 1000) }),
      NOW,
    );
    expect(health.state).toBe('silent');
    expect(health.state === 'silent' && health.message).toContain(`${CONVERTER_SILENT_AFTER_S + 15} с`);
  });

  // A dead worker's last word may have been "stale"; what matters now is that
  // nothing is running at all.
  it('prefers silent over a stale reason that is itself old', () => {
    const health = converterHealth(
      status({ staleReason: 'x', heartbeatAt: at(NOW - 10 * 60_000) }),
      NOW,
    );
    expect(health.state).toBe('silent');
  });

  it('is silent when no worker ever wrote a status', () => {
    expect(converterHealth(null, NOW).state).toBe('silent');
  });
});
