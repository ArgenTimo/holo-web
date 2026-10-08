// The holo platform's studio switcher — the same control the other studios have in their header.
import { useEffect, useRef, useState } from 'react';

import { goStudio, hubStudios, type PlatformStudio } from '../lib/platform';

export function StudioSwitch() {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<PlatformStudio[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && list === null) hubStudios().then(setList).catch(() => setList([]));
    if (!open) return;
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', f);
    return () => document.removeEventListener('mousedown', f);
  }, [open, list]);
  return (
    <div className="studio-switch" ref={ref}>
      <button type="button" className="studio-switch-btn" title="студии платформы holo" onClick={() => setOpen(!open)}>
        студия ▾
      </button>
      {open && (
        <div className="studio-switch-menu">
          {list === null && <div className="muted small">…</div>}
          {list?.length === 0 && <div className="muted small">платформа (holo-hub :8700) не отвечает</div>}
          {list?.map((s) => (
            <button key={s.id} type="button" disabled={s.id === 'web'} onClick={() => goStudio(s.id)}>
              <span className="dot" style={{ background: s.up ? s.color : '#555' }} />
              <b>{s.title}</b> <span className="muted small">{s.subtitle}</span>
            </button>
          ))}
          {!!list?.length && (
            <button type="button" onClick={() => goStudio('catalog')}>каталог работ платформы</button>
          )}
        </div>
      )}
    </div>
  );
}
