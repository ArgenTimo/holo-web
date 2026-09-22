import { useEffect } from 'react';

/**
 * Keyboard shortcuts, and the rule that keeps them from biting.
 *
 * An operator uploading twenty models works through this tool all afternoon.
 * The shortcuts are worth having — but a handler that fires while someone is
 * typing a bone name into a textarea is worse than no shortcut at all, so
 * every one of them is suppressed inside a field.
 */

export interface Shortcut {
  key: string;
  description: string;
  run(): void;
}

function typingInAField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export function useShortcuts(shortcuts: Shortcut[], enabled = true): void {
  useEffect(() => {
    if (!enabled) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (typingInAField(event.target)) return;

      const match = shortcuts.find((shortcut) => shortcut.key === event.key);
      if (!match) return;

      event.preventDefault();
      match.run();
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcuts, enabled]);
}
