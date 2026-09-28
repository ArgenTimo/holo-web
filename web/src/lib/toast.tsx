/**
 * Transient feedback that does not get lost.
 *
 * Results used to land as a paragraph inside whichever section did the work —
 * so an operator who had scrolled elsewhere never saw them, and two actions in
 * a row overwrote each other. A toast region is announced to a screen reader
 * and is in the same place every time.
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type ToastTone = 'info' | 'success' | 'error';

interface ToastAction {
  label: string;
  run(): void;
}

interface Toast {
  id: number;
  tone: ToastTone;
  text: string;
  /** Kept on screen until dismissed. Errors, mostly. */
  sticky: boolean;
  action?: ToastAction;
}

interface ToastApi {
  show(text: string, tone?: ToastTone, options?: { action?: ToastAction; durationMs?: number }): void;
  success(text: string): void;
  error(text: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const api = useMemo<ToastApi>(() => {
    const show: ToastApi['show'] = (text, tone = 'info', options = {}) => {
      const id = nextId++;
      // An error stays: it is the one the operator has to act on, and it is
      // the one most likely to arrive while they are looking elsewhere.
      const sticky = tone === 'error';
      setToasts((current) => [
        ...current,
        { id, tone, text, sticky, ...(options.action ? { action: options.action } : {}) },
      ]);
      if (!sticky) setTimeout(() => dismiss(id), options.durationMs ?? 4000);
    };
    return {
      show,
      success: (text) => show(text, 'success'),
      error: (text) => show(text, 'error'),
    };
  }, [dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.tone}`}>
            <span>{toast.text}</span>
            {toast.action && (
              <button
                type="button"
                className="link toast-action"
                onClick={() => {
                  toast.action?.run();
                  dismiss(toast.id);
                }}
              >
                {toast.action.label}
              </button>
            )}
            <button
              type="button"
              className="toast-close"
              onClick={() => dismiss(toast.id)}
              aria-label="Закрыть"
            >
              ✕
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}
