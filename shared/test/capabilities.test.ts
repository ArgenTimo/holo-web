/**
 * 03 §3.6 — the registry is closed on write and tolerant on read.
 */
import { describe, expect, it } from 'vitest';

import {
  CAPABILITY_REGISTRY,
  UnknownCapabilityError,
  assertKnownCapabilities,
  findCapability,
  isKnownCapability,
  selectableCapabilities,
} from '../src/capabilities';

describe('the registry', () => {
  it('holds exactly the pre-MVP set, with the names the main app uses', () => {
    expect(CAPABILITY_REGISTRY.map((c) => c.id)).toEqual([
      'pose.library',
      'face.blink_texture',
      'garment.baked_sets',
    ]);
  });

  it('records the kind of each capability', () => {
    expect(findCapability('pose.library')?.kind).toBe('behavioral');
    expect(findCapability('face.blink_texture')?.kind).toBe('descriptive');
    expect(findCapability('garment.baked_sets')?.kind).toBe('descriptive');
  });

  it('gives every capability a description and an introducing version', () => {
    for (const capability of CAPABILITY_REGISTRY) {
      expect(capability.description.length).toBeGreaterThan(0);
      expect(capability.since).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it('has no duplicate ids', () => {
    const ids = CAPABILITY_REGISTRY.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('on write — the server rejects what it does not know', () => {
  // A typo in a capability is a silent behaviour difference on the device.
  it('rejects an unknown id', () => {
    expect(() => assertKnownCapabilities(['pose.libary'])).toThrow(UnknownCapabilityError);
  });

  it('names every unknown id at once, not one per round', () => {
    try {
      assertKnownCapabilities(['pose.library', 'nope.one', 'nope.two']);
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(UnknownCapabilityError);
      expect((error as UnknownCapabilityError).unknown).toEqual(['nope.one', 'nope.two']);
      expect((error as Error).message).toContain('nope.one');
      expect((error as Error).message).toContain('nope.two');
      // The message lists what IS accepted, so the fix does not need the docs.
      expect((error as Error).message).toContain('pose.library');
    }
  });

  it('accepts the known set and an empty list', () => {
    expect(() => assertKnownCapabilities(['pose.library', 'face.blink_texture'])).not.toThrow();
    expect(() => assertKnownCapabilities([])).not.toThrow();
  });

  it('is case sensitive and does not trim', () => {
    expect(isKnownCapability('Pose.Library')).toBe(false);
    expect(isKnownCapability(' pose.library')).toBe(false);
    expect(isKnownCapability('pose.library')).toBe(true);
  });
});

describe('deprecation', () => {
  // Removing a capability would strand published entries that carry it.
  it('offers only non-deprecated capabilities in the UI', () => {
    expect(selectableCapabilities().every((c) => !c.deprecated)).toBe(true);
  });

  it('nothing in the pre-MVP set is deprecated yet', () => {
    expect(selectableCapabilities()).toHaveLength(CAPABILITY_REGISTRY.length);
  });
});
