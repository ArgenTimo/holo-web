import { useEffect, useRef } from 'react';

import type { Shortcut } from '../lib/shortcuts';

/** The list of shortcuts, on `?`. Undiscoverable shortcuts are decoration. */
export function ShortcutHelp({
  open,
  shortcuts,
  onClose,
}: {
  open: boolean;
  shortcuts: Shortcut[];
  onClose(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.addEventListener('close', onClose);
    return () => dialog.removeEventListener('close', onClose);
  }, [onClose]);

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="shortcuts-title">
      <h3 id="shortcuts-title">Клавиши</h3>
      <dl className="shortcut-list">
        {shortcuts.map((shortcut) => (
          <div key={shortcut.key}>
            <dt>
              <kbd>{shortcut.key === ' ' ? 'Пробел' : shortcut.key}</kbd>
            </dt>
            <dd>{shortcut.description}</dd>
          </div>
        ))}
      </dl>
      <div className="dialog-actions">
        <button type="button" onClick={onClose} autoFocus>
          Закрыть
        </button>
      </div>
    </dialog>
  );
}
