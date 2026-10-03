/**
 * Saving an effect's settings on the model a moment after the last change,
 * and turning it on or off for the app — the part every effect panel shares.
 */

import { useEffect, useRef, useState } from 'react';

import { setModelEffect } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useToast } from '../lib/toast';

export function useEffectSaver(modelId: string, effectId: string) {
  const toast = useToast();
  const [saving, setSaving] = useState<'idle' | 'pending' | 'saved'>('idle');
  const [toggling, setToggling] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  function save(settings: object) {
    setSaving('pending');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setModelEffect({ modelId, effectId, settings: settings as never })
        .then(() => setSaving('saved'))
        .catch((error: unknown) => {
          setSaving('idle');
          toast.error(describeCallableError(error));
        });
    }, 600);
  }

  /** @returns whether the catalog changed (the model is published). */
  async function toggle(enabled: boolean): Promise<boolean | null> {
    setToggling(true);
    try {
      const { data } = await setModelEffect({ modelId, effectId, enabled });
      return data.catalogChanged;
    } catch (error) {
      toast.error(describeCallableError(error));
      return null;
    } finally {
      setToggling(false);
    }
  }

  const status = saving === 'pending' ? 'сохраняю…' : saving === 'saved' ? 'сохранено в модели' : '';
  return { save, toggle, toggling, status };
}
