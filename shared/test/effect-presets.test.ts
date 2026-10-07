/**
 * The structural check on an effect preset (decision 0034): what keeps a
 * definition small, finite and parseable — and nothing that would make the
 * service a gate on which layer kinds exist.
 */

import { describe, expect, it } from 'vitest';

import {
  EFFECT_PRESET_LIMITS,
  checkEffectDefinition,
  checkEffectPresetIcon,
  checkEffectPresetName,
  newEffectPresetId,
  EFFECT_PRESET_ID,
} from '../src/index';

function definition(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    trigger: 'always',
    duration_s: 0,
    loop: true,
    layers: [
      {
        type: 'scan_band',
        enabled: true,
        height: 0.2,
        direction: 'down',
        additive: false,
        colors: ['#ff6a1a', '#ffd36b'],
        alpha: { ramp: [0, 1], seconds: 1.5, delay_s: 0, loop: 'pingpong', ease: 'inout' },
        glow: { pulse: [0.2, 1], hz: 0.5 },
        noise: { flicker: [0, 0.3], hz: 20 },
      },
    ],
    ...overrides,
  };
}

function layer(params: Record<string, unknown>): Record<string, unknown> {
  return definition({ layers: [{ type: 'glow', ...params }] });
}

const rejected = (raw: unknown): string => {
  const result = checkEffectDefinition(raw);
  expect(result.ok).toBe(false);
  return result.ok ? '' : result.error;
};

describe('checkEffectDefinition — accepts', () => {
  it('a definition with every kind of param', () => {
    const raw = definition();
    expect(checkEffectDefinition(raw)).toEqual({ ok: true, value: raw });
  });

  // The app skips a layer type it does not know; the studio adds kinds
  // without the service. A whitelist here would make every new kind a
  // backend change.
  it('a layer type the service has never heard of, with params nobody listed', () => {
    const raw = definition({
      layers: [{ type: 'brand_new_kind_2027', whatever_param: 3, anotherOne: 'x' }],
    });
    expect(checkEffectDefinition(raw).ok).toBe(true);
  });

  it('a layer without enabled, and a place trigger with a finite duration', () => {
    expect(checkEffectDefinition(definition({ trigger: 'place', duration_s: 600, loop: false, layers: [{ type: 'a' }] })).ok).toBe(
      true,
    );
  });

  it('16 layers of 48 params each, within the size limit', () => {
    const params = Object.fromEntries(Array.from({ length: 48 }, (_, i) => [`p${i}`, i]));
    const raw = definition({ layers: Array.from({ length: 16 }, () => ({ type: 'glow', ...params })) });
    expect(checkEffectDefinition(raw).ok).toBe(true);
  });
});

describe('checkEffectDefinition — rejects', () => {
  it('non-finite numbers, wherever they are', () => {
    expect(rejected(layer({ speed: Number.NaN }))).toContain('finite');
    expect(rejected(layer({ speed: Number.POSITIVE_INFINITY }))).toContain('finite');
    rejected(layer({ alpha: { ramp: [0, Number.NaN], seconds: 1 } }));
    rejected(layer({ glow: { pulse: [0, 1], hz: Number.POSITIVE_INFINITY } }));
    rejected(definition({ duration_s: Number.NaN }));
  });

  it('a definition over 16 KB as JSON', () => {
    const long = 'x'.repeat(EFFECT_PRESET_LIMITS.maxStringChars);
    const params = Object.fromEntries(Array.from({ length: 48 }, (_, i) => [`param_${i}`, long]));
    const raw = definition({ layers: Array.from({ length: 16 }, () => ({ type: 'glow', ...params })) });
    expect(JSON.stringify(raw).length).toBeGreaterThan(EFFECT_PRESET_LIMITS.maxDefinitionBytes);
    expect(rejected(raw)).toContain('bytes');
  });

  it('no layers, or more than 16', () => {
    rejected(definition({ layers: [] }));
    rejected(definition({ layers: Array.from({ length: 17 }, () => ({ type: 'glow' })) }));
    rejected(definition({ layers: 'glow' }));
  });

  it('more than 48 params on a layer', () => {
    const params = Object.fromEntries(Array.from({ length: 49 }, (_, i) => [`p${i}`, 1]));
    expect(rejected(layer(params))).toContain('48');
  });

  it('a layer type that is not a plain key', () => {
    rejected(definition({ layers: [{ type: 'Glow' }] }));
    rejected(definition({ layers: [{ type: 'a'.repeat(33) }] }));
    rejected(definition({ layers: [{ type: 'glow-ring' }] }));
    rejected(definition({ layers: [{}] }));
    rejected(definition({ layers: [['glow']] }));
  });

  it('a wrong trigger, duration or loop', () => {
    rejected(definition({ trigger: 'tap' }));
    rejected(definition({ duration_s: -1 }));
    rejected(definition({ duration_s: 601 }));
    rejected(definition({ loop: 'yes' }));
    rejected(definition({ extra: 1 }));
    rejected(null);
    rejected([]);
  });

  it('params of the wrong shape', () => {
    rejected(layer({ enabled: 'yes' }));
    rejected(layer({ label: 'x'.repeat(65) }));
    rejected(layer({ colors: [] }));
    rejected(layer({ colors: ['#000', '#111', '#222', '#333', '#444'] }));
    rejected(layer({ colors: [1, 2] }));
    rejected(layer({ nested: { a: 1 } }));
    rejected(layer({ nothing: null }));
    rejected(layer({ 'a.b': 1 }));
    rejected(layer({ __name__: 1 }));
  });

  it('malformed curves', () => {
    rejected(layer({ c: { ramp: [0], seconds: 1 } }));
    rejected(layer({ c: { ramp: [0, 1], seconds: 0 } }));
    rejected(layer({ c: { ramp: [0, 1], seconds: 1, delay_s: -1 } }));
    rejected(layer({ c: { ramp: [0, 1], seconds: 1, loop: 'forever' } }));
    rejected(layer({ c: { ramp: [0, 1], seconds: 1, ease: 'bounce' } }));
    rejected(layer({ c: { ramp: [0, 1], seconds: 1, hz: 2 } }));
    rejected(layer({ c: { pulse: [0, 1], hz: 0 } }));
    rejected(layer({ c: { flicker: [0, 1] } }));
    rejected(layer({ c: { flicker: [0, 1], hz: 2, seconds: 1 } }));
  });
});

describe('a preset name, icon and id', () => {
  it('trims the name and keeps it to 1..60 chars', () => {
    expect(checkEffectPresetName('  Сборка  ')).toEqual({ ok: true, value: 'Сборка' });
    expect(checkEffectPresetName('   ').ok).toBe(false);
    expect(checkEffectPresetName('я'.repeat(61)).ok).toBe(false);
    expect(checkEffectPresetName(5).ok).toBe(false);
  });

  it('takes an icon key and nothing else', () => {
    expect(checkEffectPresetIcon('sparkle-2_x').ok).toBe(true);
    expect(checkEffectPresetIcon('Sparkle').ok).toBe(false);
    expect(checkEffectPresetIcon('').ok).toBe(false);
    expect(checkEffectPresetIcon('a'.repeat(33)).ok).toBe(false);
  });

  it('makes ids that the id check accepts', () => {
    expect(newEffectPresetId()).toMatch(EFFECT_PRESET_ID);
  });
});
