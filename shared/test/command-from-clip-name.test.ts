/**
 * 11 §11.7 — one `.blend` from an artist becomes a set of commands for the
 * phone, so the clip name has to become a `command` that 03 §3.1 accepts.
 */
import { describe, expect, it } from 'vitest';

import { COMMAND_PATTERN, commandFromClipName, isValidCommand } from '../src/validation';

describe('commandFromClipName', () => {
  it.each([
    ['Sit_Down', 'sit_down'],
    ['Wave Hand', 'wave_hand'],
    ['idle-breathe', 'idle_breathe'],
    ['Armature|Sit', 'sit'],
    ['sit', 'sit'],
    ['IDLE', 'idle'],
    ['Walk   Forward', 'walk_forward'],
    ['__Sit__', 'sit'],
    ['Sit.Down.001', 'sit_down_001'],
    ['Сядь|Sit', 'sit'],
  ])('%s → %s', (clipName, expected) => {
    expect(commandFromClipName(clipName)).toBe(expected);
  });

  it('prefixes a leading digit so the pattern still matches', () => {
    expect(commandFromClipName('2_hand_wave')).toBe('a2_hand_wave');
  });

  // An empty field the operator must fill beats a plausible wrong command: the
  // app maps its UI through this string.
  it.each(['', '   ', '___', '|', 'Сядь', '...'])('gives up on %j', (clipName) => {
    expect(commandFromClipName(clipName)).toBeNull();
  });

  it('gives up rather than emitting a one-character command', () => {
    // The pattern needs at least two characters: ^[a-z][a-z0-9_]{1,40}$
    expect(commandFromClipName('X')).toBeNull();
    expect(commandFromClipName('ab')).toBe('ab');
  });

  it('truncates a long name to something the pattern accepts', () => {
    const result = commandFromClipName('A'.repeat(80));
    expect(result).not.toBeNull();
    expect(isValidCommand(result as string)).toBe(true);
    expect((result as string).length).toBeLessThanOrEqual(41);
  });

  it('never returns a value the pattern would reject', () => {
    const names = [
      'Sit_Down', '2x', 'Armature|Walk-Cycle', '   spaced   ', 'ПРИВЕТ|Hi',
      'a'.repeat(100), 'Mixamo.com|Sitting', '__', 'run!!!', 'jump#1',
    ];
    for (const name of names) {
      const command = commandFromClipName(name);
      if (command !== null) {
        expect(COMMAND_PATTERN.test(command)).toBe(true);
      }
    }
  });
});
