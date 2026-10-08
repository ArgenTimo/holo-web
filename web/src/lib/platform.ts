/**
 * The console inside the holo platform (holo-hub, http://127.0.0.1:8700): the studio switcher, «open this model in
 * the effects studio», and following the platform — when the hub hands a model over to holo-web it sets the model on
 * holo-web's platform API (platform/, :5010) and the console opens it.
 * Everything here is optional: without the hub the console works as before.
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

export const HUB = 'http://127.0.0.1:8700';
export const PLATFORM_API = 'http://127.0.0.1:5010';
export const inHub = typeof window !== 'undefined' && window.parent !== window;

export interface PlatformStudio { id: string; title: string; subtitle: string; color: string; up: boolean }

export async function hubStudios(): Promise<PlatformStudio[]> {
  const r = await fetch(`${HUB}/api/studios`);
  if (!r.ok) throw new Error(`holo-hub ${r.status}`);
  return (await r.json()) as PlatformStudio[];
}

/** switch to another studio: inside the hub — ask it; standalone — open the hub on that tab */
export function goStudio(id: string): void {
  const tab = id === 'catalog' || id === 'tasks' || id === 'feed';
  if (inHub) window.parent.postMessage(tab ? { type: 'hub:goto', tab: id } : { type: 'hub:goto', studio: id }, '*');
  else window.location.href = `${HUB}/?open=${id}`;
}

/** open a (published) model in the effects studio, then switch there */
export async function openInFxStudio(modelId: string): Promise<void> {
  const r = await fetch(`${HUB}/api/studios/fx/focus`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: modelId }),
  });
  if (!r.ok) throw new Error('платформа (holo-hub) не ответила — запущена ли она?');
  goStudio('fx');
}

/** follow the platform: a model handed over to holo-web opens here */
export function useFollowPlatform(): void {
  const navigate = useNavigate();
  useEffect(() => {
    let ws: WebSocket | null = null;
    let stop = false;
    let retry = 2000;
    const open = () => {
      try { ws = new WebSocket(PLATFORM_API.replace('http', 'ws') + '/ws'); } catch { return; }
      ws.onmessage = async (m) => {
        const e = JSON.parse(String(m.data)) as { type: string };
        if (e.type !== 'state') return;
        const st = (await (await fetch(`${PLATFORM_API}/api/state`)).json()) as { model_id: string | null };
        if (st.model_id && !window.location.pathname.endsWith(st.model_id)) navigate(`/models/${st.model_id}`);
      };
      ws.onclose = () => { if (!stop) setTimeout(open, (retry = Math.min(retry * 2, 30000))); };
    };
    open();
    return () => { stop = true; ws?.close(); };
  }, [navigate]);
}
