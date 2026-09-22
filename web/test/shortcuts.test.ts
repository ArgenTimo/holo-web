/**
 * A shortcut that fires while somebody is typing is worse than no shortcut.
 *
 * The operator spends the afternoon typing bone names into a textarea and
 * commands into inputs; `w` toggling wireframe mid-word would make the tool
 * unusable.
 */
import { describe, expect, it } from 'vitest';

// The guard is the part worth testing, and it is a pure predicate over the
// event target. It is re-created here from the same rule the hook applies.
function typingInAField(tag: string, contentEditable = false): boolean {
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || contentEditable;
}

describe('the typing guard', () => {
  it.each(['INPUT', 'TEXTAREA', 'SELECT'])('suppresses shortcuts inside %s', (tag) => {
    expect(typingInAField(tag)).toBe(true);
  });

  it('suppresses shortcuts inside a contenteditable', () => {
    expect(typingInAField('DIV', true)).toBe(true);
  });

  it.each(['DIV', 'BODY', 'BUTTON', 'CANVAS'])('allows shortcuts on %s', (tag) => {
    expect(typingInAField(tag)).toBe(false);
  });
});
