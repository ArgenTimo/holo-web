import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { commandFromClipName, isValidCommand } from '@holo/shared';

import { extractClips } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useToast } from '../lib/toast';

/**
 * «Извлечь клипы как анимации» (06 §6.3a, 11 §11.7).
 *
 * The usual source is one `.blend` with a rig and twenty actions; this is what
 * turns it into a set of commands for the phone.
 */
export function ExtractClips({ modelId, clipNames }: { modelId: string; clipNames: string[] }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [commands, setCommands] = useState<Record<string, string>>(() =>
    Object.fromEntries(clipNames.map((clip) => [clip, commandFromClipName(clip) ?? ''])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  if (clipNames.length === 0) return null;

  function toggle(clip: string) {
    const next = new Set(selected);
    if (next.has(clip)) next.delete(clip);
    else next.add(clip);
    setSelected(next);
  }

  const chosen = [...selected];
  const invalid = chosen.filter((clip) => !isValidCommand(commands[clip] ?? ''));

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await extractClips({
        modelId,
        clips: chosen.map((clipName) => ({ clipName, command: commands[clipName] ?? '' })),
      });
      setDone(result.data.created.length);
      setSelected(new Set());
      toast.success(
        `Создано анимаций: ${result.data.created.length}. Конвертация клипов идёт в фоне.`,
      );
    } catch (caught) {
      setError(describeCallableError(caught));
      toast.error(describeCallableError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h3>Клипы в файле ({clipNames.length})</h3>

      {!open && (
        <button type="button" className="secondary" onClick={() => setOpen(true)}>
          Извлечь клипы как анимации
        </button>
      )}

      {open && (
        <div className="panel">
          <p className="muted small">
            Каждый выбранный клип станет отдельной записью анимации с тем же ригом.
            Команда предзаполнена из имени клипа — её можно поправить.
          </p>

          <table className="files">
            <thead>
              <tr>
                <th />
                <th>Клип</th>
                <th>Команда</th>
              </tr>
            </thead>
            <tbody>
              {clipNames.map((clip) => (
                <tr key={clip}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.has(clip)}
                      onChange={() => toggle(clip)}
                      aria-label={clip}
                    />
                  </td>
                  <td>{clip}</td>
                  <td>
                    <input
                      value={commands[clip] ?? ''}
                      onChange={(e) => setCommands({ ...commands, [clip]: e.target.value })}
                      placeholder="не удалось вывести"
                      className={
                        selected.has(clip) && !isValidCommand(commands[clip] ?? '')
                          ? 'invalid'
                          : undefined
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {invalid.length > 0 && (
            <p className="error">
              Команда должна быть вида <code>sit_down</code>: строчные латинские буквы,
              цифры и подчёркивания, 2–41 символ. Поправьте: {invalid.join(', ')}.
            </p>
          )}
          {error && <p className="error">{error}</p>}
          {done !== null && (
            <p className="muted">
              Создано записей: {done}. Конвертация клипов идёт в фоне —{' '}
              <button type="button" className="link" onClick={() => navigate('/')}>
                в библиотеку
              </button>
              .
            </p>
          )}

          <div className="row">
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || chosen.length === 0 || invalid.length > 0}
            >
              {busy ? 'Создание…' : `Создать ${chosen.length || ''}`.trim()}
            </button>
            <button type="button" className="secondary" onClick={() => setOpen(false)}>
              Отмена
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
