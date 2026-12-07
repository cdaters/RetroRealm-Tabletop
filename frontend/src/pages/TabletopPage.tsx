import { calibratedView } from '@/utils/tabletopScale';
import { useTabletopScale } from '@/hooks/useTabletopScale';
import { TabletopScaleControls } from '@/components/campaign/TabletopScaleControls';
import { TabletopListening } from '@/components/campaign/TabletopListening';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import type { TabletopFrame } from '@/types/tabletop';
import { rememberTabletop } from '@/utils/tabletopMemory';
import { AboutButton } from '@/components/common/AboutDialog';
import Button from '@/components/ui/Button';

function DisplayPicture({ campaignId, mapId, grant, title }: { campaignId: string; mapId: string; grant: string; title: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    const reader = new FileReader();
    const key = sessionStorage.getItem('tabletop:' + campaignId);
    void fetch(`/api/campaigns/${campaignId}/tabletop/view?map=${mapId}&picture=${grant}`, {
      headers: { Authorization: 'Bearer ' + key }, credentials: 'omit', cache: 'no-store', signal: abort.signal,
    }).then(async response => {
      if (!response.ok) return;
      const blob = await response.blob();
      if (abort.signal.aborted) return;
      reader.onload = () => { if (!abort.signal.aborted && typeof reader.result === 'string') setUrl(reader.result); };
      reader.readAsDataURL(blob);
    }).catch(() => {});
    return () => { abort.abort(); reader.abort(); };
  }, [campaignId, mapId, grant]);
  return url ? <img src={url} alt={title} className="max-h-[45vh] max-w-full object-contain" /> : null;
}

export default function TabletopPage({ personal = false }: { personal?: boolean }) {
  const { id = '' } = useParams();
  const scale = useTabletopScale(!personal);
  const [frame, setFrame] = useState<TabletopFrame | null>(null);
  const [status, setStatus] = useState('Connecting');
  const [image, setImage] = useState('');
  const [controls, setControls] = useState(true);
  const [labels, setLabels] = useState(true);
  const [lights, setLights] = useState(true);
  const [order, setOrder] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const slot = 'tabletop:' + id;
    const key = personal ? null : window.location.hash.slice(1) || sessionStorage.getItem(slot);
    if (!personal && !key) {
      setStatus('Open the private link from your GM.');
      return;
    }
    const memorySlot = slot + ':memory';
    if (!personal && key) {
      if (sessionStorage.getItem(slot) !== key) {
        sessionStorage.removeItem(memorySlot);
        sessionStorage.removeItem(slot + ':audio');
      }
      sessionStorage.setItem(slot, key);
      window.history.replaceState(null, '', window.location.pathname);
    }
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let terrain = '';
    let skew = 0;
    async function poll() {
      try {
        const endpoint = personal ? 'personal-sight' : 'tabletop/view';
        const result = await fetch('/api/campaigns/' + id + '/' + endpoint + '?terrain=' + terrain, {
          headers: personal ? {} : { Authorization: 'Bearer ' + key },
          credentials: personal ? 'same-origin' : 'omit',
          cache: 'no-store',
          signal: abort.signal,
        });
        if (result.status === 401 || result.status === 403) {
          if (!personal) { sessionStorage.removeItem(slot); sessionStorage.removeItem(memorySlot); sessionStorage.removeItem(slot + ':audio'); }
          setFrame(null);
          setImage('');
          setStatus(personal ? 'Sign in with a current player seat to see your map.' : 'Display access ended. Open a new link from your GM.');
          return;
        }
        if (!result.ok) throw new Error('Unavailable');
        const next: TabletopFrame = await result.json();
        if (abort.signal.aborted) return;
        skew = next.serverTime - Date.now();
        setNow(next.serverTime);
        if (next.scene?.terrain.data) {
          const picture = personal ? 'data:image/png;base64,' + next.scene.terrain.data : await rememberTabletop(
            memorySlot,
            next.scene.terrain.memory,
            next.scene.terrain.data,
          );
          if (abort.signal.aborted) return;
          terrain = next.scene.terrain.key;
          setImage(picture);
        }
        if (!next.scene) {
          terrain = '';
          setImage('');
        }
        setFrame(next);
        setStatus('Connected');
      } catch {
        if (abort.signal.aborted) return;
        terrain = '';
        setFrame(null);
        setImage('');
        setStatus('Reconnecting');
      }
      if (!abort.signal.aborted) timer = setTimeout(() => void poll(), 2000);
    }
    void poll();
    const tick = setInterval(() => setNow(Date.now() + skew), 500);
    return () => {
      abort.abort();
      clearTimeout(timer);
      clearInterval(tick);
    };
  }, [id, personal]);
  const scene = frame?.scene;
  const party = scene?.tokens.filter((t) => t.party) ?? [];
  const camera = frame?.camera;
  const zoom = camera?.zoom ?? 1;
  let x = camera?.x ?? 0.5,
    y = camera?.y ?? 0.5;
  if (camera?.follow && scene && party.length) {
    x = party.reduce((n, t) => n + t.position.x + t.size.width / 2, 0) / party.length / scene.width;
    y = 1 - party.reduce((n, t) => n + t.position.y + t.size.height / 2, 0) / party.length / scene.height;
  }
  const fitView = scene
    ? [
        (x - 0.5 / zoom) * scene.width,
        (y - 0.5 / zoom) * scene.height,
        scene.width / zoom,
        scene.height / zoom,
      ].join(' ')
    : '';
  const view = scene && scale.active
    ? calibratedView(x * scene.width, y * scene.height, scale.viewport, scale.active)
    : fitView;
  return (
    <main id="main-content" className="relative h-dvh w-full overflow-hidden bg-black text-white">
      {scene && (
        <svg viewBox={view} role="img" aria-label={scene.name} className="h-full w-full">
          <image href={image} width={scene.width} height={scene.height} preserveAspectRatio="none" />
          {scene.tokens.map((t) => {
            const cx = t.position.x + t.size.width / 2,
              cy = scene.height - t.position.y - t.size.height / 2;
            return (
              <g key={t.id}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={Math.min(t.size.width, t.size.height) * 0.42}
                  fill={t.party ? 'var(--color-moss-green)' : 'var(--color-stone-gray)'}
                  stroke="white"
                  strokeWidth=".06"
                />
                {labels && (
                  <text
                    x={cx}
                    y={cy - 0.52}
                    textAnchor="middle"
                    fontSize=".5"
                    fill="white"
                    stroke="black"
                    strokeWidth=".1"
                    paintOrder="stroke"
                  >
                    {t.name || 'Obscured'}
                    {t.hp !== undefined ? ' · ' + t.hp + ' HP' : ''}
                    {t.conditions.length ? ' · ' + t.conditions.join(', ') : ''}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {scene && !!frame?.discoveries?.length && <aside aria-label="Shared discoveries" className="absolute left-4 top-4 max-h-[65vh] max-w-[55vw] space-y-2 overflow-auto rounded bg-black/90 p-3">
        {frame.discoveries.map(item => <article key={item.id}><h2 className="font-semibold">{item.title}</h2>
          <p className="whitespace-pre-wrap">{item.text}</p>
          {item.picture && <DisplayPicture campaignId={id} mapId={scene.id} grant={item.picture} title={item.title} />}
        </article>)}
      </aside>}
      {!scene && (
        <p className="absolute inset-0 grid place-items-center text-xl">
          {status === 'Connected' ? (personal ? 'Waiting for your GM to share personal sight on the current map' : 'Waiting for the current map') : status}
        </p>
      )}
      {lights && scene && (scene.timers.length > 0 || scene.lightRound !== undefined) && (
        <aside
          aria-label="Party light countdowns"
          className="absolute bottom-4 left-4 rounded bg-black/80 p-3 text-2xl tabular-nums"
        >
          {scene.lightRound !== undefined && <p>Completed rounds: {scene.lightRound}</p>}
          {scene.timers.map((t) => {
            const sec = Math.ceil(Math.max(0, t.deadline === null ? t.remainingMs : t.deadline - now) / 1000);
            return (
              <p key={t.id}>
                {t.name} {t.remainingRounds === undefined
                  ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
                  : `${t.remainingRounds} ${t.remainingRounds === 1 ? 'round' : 'rounds'}`}
              </p>
            );
          })}
        </aside>
      )}
      {order && !!scene?.initiative.length && (
        <ol className="absolute right-4 top-16 rounded bg-black/80 p-3 text-lg">
          {scene.groupTurn && <li className="font-semibold">
            Round {scene.combatRound} · {scene.groupTurn === 'party' ? 'Party turn' : 'Opposition turn'}
          </li>}
          {scene.initiative.map((e) => (
            <li key={e.id}>
              {e.active ? '▶ ' : ''}
              {scene.tokens.find((t) => t.id === e.id)?.name || 'Obscured'}
            </li>
          ))}
        </ol>
      )}
      <div className="absolute inset-x-2 top-2 ml-auto flex w-fit max-w-full flex-wrap items-center gap-3 rounded bg-black/80 p-2">
        {!personal && frame && <TabletopListening key={id} campaignId={id} controls={controls} connected={status !== 'Reconnecting'}/>}
        {controls && (
          <>
            <span role="status">
              {scene?.name} {status}
            </span>
            <details className="relative">
              <summary className="cursor-pointer px-1 py-2">Overlays</summary>
              <div className="absolute right-0 z-10 grid w-48 gap-2 rounded bg-black/95 p-3">
                <label>
                  <input type="checkbox" checked={lights} onChange={(e) => setLights(e.target.checked)} /> Lights
                </label>
                <label>
                  <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Names
                  and conditions
                </label>
                <label>
                  <input type="checkbox" checked={order} onChange={(e) => setOrder(e.target.checked)} />{' '}
                  Initiative
                </label>
              </div>
            </details>
            <Button
              size="sm"
              onClick={() => {
                const action = document.fullscreenElement
                  ? document.exitFullscreen()
                  : document.documentElement.requestFullscreen();
                void action.catch(() => setStatus('Fullscreen unavailable'));
              }}
            >
              Fullscreen
            </Button>
            {!personal && <TabletopScaleControls scale={scale}/>}
            <AboutButton className="text-white hover:text-white" />
          </>
        )}
        <button
          aria-label={controls ? 'Hide controls' : 'Show controls'}
          onClick={() => setControls(!controls)}
        >
          {controls ? 'Hide' : '⋯'}
        </button>
      </div>
    </main>
  );
}
