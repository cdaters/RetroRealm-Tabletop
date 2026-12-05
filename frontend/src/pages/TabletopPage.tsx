import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import type { TabletopFrame } from '@/types/tabletop';
import { rememberTabletop } from '@/utils/tabletopMemory';
import { AboutButton } from '@/components/common/AboutDialog';
import Button from '@/components/ui/Button';

export default function TabletopPage() {
  const { id = '' } = useParams();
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
    const key = window.location.hash.slice(1) || sessionStorage.getItem(slot);
    if (!key) {
      setStatus('Open the private link from your GM.');
      return;
    }
    const memorySlot = slot + ':memory';
    if (sessionStorage.getItem(slot) !== key) sessionStorage.removeItem(memorySlot);
    sessionStorage.setItem(slot, key);
    window.history.replaceState(null, '', window.location.pathname);
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let terrain = '';
    let skew = 0;
    async function poll() {
      try {
        const result = await fetch('/api/campaigns/' + id + '/tabletop/view?terrain=' + terrain, {
          headers: { Authorization: 'Bearer ' + key },
          credentials: 'omit',
          cache: 'no-store',
          signal: abort.signal,
        });
        if (result.status === 401) {
          sessionStorage.removeItem(slot);
          sessionStorage.removeItem(memorySlot);
          setFrame(null);
          setImage('');
          setStatus('Display access ended. Open a new link from your GM.');
          return;
        }
        if (!result.ok) throw new Error('Unavailable');
        const next: TabletopFrame = await result.json();
        if (abort.signal.aborted) return;
        skew = next.serverTime - Date.now();
        setNow(next.serverTime);
        if (next.scene?.terrain.data) {
          const picture = await rememberTabletop(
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
  }, [id]);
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
  const view = scene
    ? [
        (x - 0.5 / zoom) * scene.width,
        (y - 0.5 / zoom) * scene.height,
        scene.width / zoom,
        scene.height / zoom,
      ].join(' ')
    : '';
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
      {!scene && (
        <p className="absolute inset-0 grid place-items-center text-xl">
          {status === 'Connected' ? 'Waiting for the current map' : status}
        </p>
      )}
      {lights && !!scene?.timers.length && (
        <aside
          aria-label="Party light countdowns"
          className="absolute bottom-4 left-4 rounded bg-black/80 p-3 text-2xl tabular-nums"
        >
          {scene.timers.map((t) => {
            const sec = Math.ceil(Math.max(0, t.deadline === null ? t.remainingMs : t.deadline - now) / 1000);
            return (
              <p key={t.id}>
                {t.name} {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, '0')}
              </p>
            );
          })}
        </aside>
      )}
      {order && !!scene?.initiative.length && (
        <ol className="absolute right-4 top-16 rounded bg-black/80 p-3 text-lg">
          {scene.initiative.map((e) => (
            <li key={e.id}>
              {e.active ? '▶ ' : ''}
              {scene.tokens.find((t) => t.id === e.id)?.name || 'Obscured'}
            </li>
          ))}
        </ol>
      )}
      <div className="absolute top-2 right-2 flex flex-wrap items-center gap-3 rounded bg-black/80 p-2">
        {controls && (
          <>
            <span role="status">
              {scene?.name} {status}
            </span>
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
