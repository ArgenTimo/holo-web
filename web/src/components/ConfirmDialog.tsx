import { useEffect, useRef, type ReactNode } from 'react';

/**
 * A real modal for anything that cannot be taken back.
 *
 * `<dialog showModal>` rather than a div: the browser gives the focus trap, the
 * Escape key, the inert background and the top-layer stacking for free, and
 * gets them right in ways a hand-rolled overlay usually does not.
 */
export function ConfirmDialog({
  open,
  title,
  confirmLabel,
  tone = 'normal',
  busy = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  tone?: 'normal' | 'danger';
  busy?: boolean;
  onConfirm(): void;
  onCancel(): void;
  children?: ReactNode;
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
    // Escape and the backdrop both mean cancel; `close` covers both.
    const onClose = () => onCancel();
    dialog.addEventListener('close', onClose);
    return () => dialog.removeEventListener('close', onClose);
  }, [onCancel]);

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="dialog-title">
      <h3 id="dialog-title">{title}</h3>
      <div className="dialog-body">{children}</div>
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
          Отмена
        </button>
        <button
          type="button"
          className={tone === 'danger' ? 'danger-button-solid' : ''}
          onClick={onConfirm}
          disabled={busy}
          autoFocus
        >
          {busy ? 'Выполняю…' : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
