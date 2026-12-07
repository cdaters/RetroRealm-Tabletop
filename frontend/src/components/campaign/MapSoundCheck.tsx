import { useCallback, useEffect, useRef, useState } from 'react';
import { mapGridPoint } from './map/mapGridPoint';
import { randomId } from '@/utils/uuid';
import { useCampaign } from '@/contexts/CampaignContext';
import { useAtmosphereMute } from '@/hooks/useAtmosphereMute';
import api from '@/services/api';
import type { Asset, Campaign, CampaignMap } from '@/types';
import type { PreparedEmitter, EmitterEdit } from '@/types/ambientVoice';
import { apiErrorMessage } from '@/utils/errors';

const field = 'rounded border border-moss-green/30 bg-parchment p-1';
function Audition({ campaign, map, assets }: { campaign: Campaign; map: CampaignMap; assets: Asset[] }) {
  const [file, setFile] = useState('');
  const [seat, setSeat] = useState('');
  const [column, setColumn] = useState('1'), [row, setRow] = useState('1');
  const [zonePoints, setZonePoints] = useState<{ x: number; y: number }[] | null>(null);
  const [cornerX, setCornerX] = useState('0'), [cornerY, setCornerY] = useState('0');
  const validShape = zonePoints === null || zonePoints.length >= 3;
  function addCorner(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > map.width || y > map.height) {
      setError('Choose a corner inside this map.');
      return;
    }
    reset();
    setZonePoints(points => points && points.length < 32 ? [...points, { x, y }] : points);
  }
  const [feet, setFeet] = useState('30');
  const [spirit, setSpirit] = useState(false), [walls, setWalls] = useState(true);
  const [gain, setGain] = useState<number | null>(null), [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null), request = useRef(0);
  const [sources, setSources] = useState<PreparedEmitter[]>([]);
  const [sourceKey, setKey] = useState(() => randomId());
  const [revision, setRevision] = useState<string | null>(null);
  const [name, setName] = useState(''), [enabled, setEnabled] = useState(false);
  const [volume, setVolume] = useState('0.5'), [loop, setLoop] = useState(true), [windowSeconds, setWindow] = useState('30');
  const [busy, setBusy] = useState(false), [saved, setSaved] = useState('');
  const reload = useCallback(async () => {
    const { sources: rows } = await api.mapEmitters(campaign.id, map.id);
    setSources(rows);
    return rows;
  }, [campaign.id, map.id]);
  useEffect(() => { void reload().catch(() => setError('Could not load saved map sounds.')); }, [reload]);
  function choose(row?: PreparedEmitter) {
    reset(); setSaved('');
    setKey(row?.sourceKey ?? randomId()); setRevision(row?.revision ?? null);
    setName(row?.name ?? ''); setFile(row?.assetId ?? ''); setEnabled(row?.enabled ?? false);
    setVolume(String(row?.volume ?? 0.5)); setLoop(row?.loop ?? true); setWindow(String(row?.windowSeconds ?? 30));
    setColumn(String(row?.column ?? 1)); setRow(String(row?.row ?? 1)); setFeet(String(row?.radiusFeet ?? 30));
    setZonePoints(row?.zonePoints ?? null);
    setSpirit(row?.spirit ?? false); setWalls(row?.dampenWalls ?? true);
  }
  async function write(remove: boolean) {
    if (busy) return;
    setBusy(true); setError(''); setSaved('');
    const command: EmitterEdit = remove && revision ? { action: 'remove', revision, sourceKey } : {
      action: 'save', revision, enabled, definition: { sourceKey, name, assetId: file, column: Number(column),
        row: Number(row), radiusFeet: Number(feet), volume: Number(volume), loop, windowSeconds: Number(windowSeconds),
        dampenWalls: walls, spirit, zonePoints },
    };
    try {
      await api.editEmitter(campaign.id, map.id, command);
      const rows = await reload();
      choose(rows.find(r => r.sourceKey === sourceKey));
      setSaved(remove ? 'Sound removed.' : 'Map sound saved.');
    } catch (err) {
      setError(apiErrorMessage(err) || 'Could not save this map sound.');
      await reload().catch(() => {});
    } finally { setBusy(false); }
  }
  const muted = useAtmosphereMute();
  useEffect(() => {
    const element = audio.current;
    return () => { element?.pause(); };
  }, [file, gain]);
  function reset() {
    request.current++;
    audio.current?.pause();
    setPlaying(false); setGain(null); setError('');
  }
  async function measure() {
    reset();
    const ticket = request.current;
    try {
      const reply = await api.checkSoundPosition(campaign.id, { mapId: map.id, playerId: seat || null,
        column: Number(column), row: Number(row), radiusFeet: Number(feet), spirit, dampenWalls: walls, zonePoints });
      if (ticket === request.current) setGain(reply.gain);
    } catch (err) {
      if (ticket === request.current) setError(apiErrorMessage(err) || 'Could not check this position.');
    }
  }
  function preview() {
    const element = audio.current;
    if (!element || gain === null) return;
    if (playing) { element.pause(); setPlaying(false); return; }
    element.volume = gain * (revision || name ? Number(volume) : 1);
    element.currentTime = 0;
    void element.play().then(() => setPlaying(true)).catch(() => setError('The selected audio could not play.'));
  }
  return <div className="space-y-2 pt-2 text-sm" onChange={reset}>
    <label className="block">Saved map sound <select className={field} value={revision ? sourceKey : ''} disabled={busy}
      onChange={e => choose(sources.find(r => r.sourceKey === e.target.value))}>
      <option value="">New sound or local audition</option>
      {sources.map(source => <option key={source.sourceKey} value={source.sourceKey}>{source.name}{source.enabled && !source.running ? ' (held)' : ''}</option>)}
    </select></label>
    <label className="block">Listener <select className={field} value={seat} onChange={e => setSeat(e.target.value)}>
      <option value="">Public party</option>
      {campaign.memberships?.filter(m => m.role === 'PLAYER' || m.role === 'SPECTATOR').map(m =>
        <option key={m.userId} value={m.userId}>{m.user?.displayName ?? 'Campaign member'}</option>)}
    </select></label>
    <label className="block">Sound area <select className={field} value={zonePoints ? 'zone' : 'point'}
      onChange={e => setZonePoints(e.target.value === 'zone' ? [] : null)}>
      <option value="point">Fixed source</option><option value="zone">Environmental zone</option>
    </select></label>
    {zonePoints ? <p>Tap the corners around the area on {map.name}. Where zones overlap, each plays at its own level.</p>
      : <p>Count columns from the left and rows from the top of {map.name}.</p>}
    <svg viewBox={`0 0 ${map.width} ${map.height}`} aria-label="Place sound on map" role="img"
      className="block w-full cursor-crosshair border border-moss-green/30 bg-parchment"
      style={{ maxHeight: 240 }} onPointerDown={e => {
        const point = mapGridPoint(e.currentTarget, e.clientX, e.clientY, map.width, map.height);
        if (!point) return;
        if (zonePoints) addCorner(Math.round(point.x * 10) / 10, Math.round(point.y * 10) / 10);
        else if (point.x < map.width && point.y < map.height) {
          reset(); setColumn(String(Math.floor(point.x) + 1)); setRow(String(Math.floor(point.y) + 1));
        }
      }}>
      {(map.baseLayerUrl || map.imageUrl)?.startsWith('/api/') && <image href={map.baseLayerUrl || map.imageUrl} width={map.width} height={map.height} preserveAspectRatio="none" />}
      <rect width={map.width} height={map.height} fill="none" stroke="currentColor" strokeWidth=".08" />
      {sources.filter(s => s.zonePoints && s.sourceKey !== sourceKey && s.spirit === spirit).map(s =>
        <polygon key={s.sourceKey} points={s.zonePoints!.map(p => p.x + ',' + p.y).join(' ')}
          fill="#438798" fillOpacity=".1" stroke="#438798" strokeWidth=".06" />)}
      {zonePoints ? <g>
        <polygon points={zonePoints.map(p => p.x + ',' + p.y).join(' ')} fill="#438798" fillOpacity=".35" stroke="#204a56" strokeWidth=".12" />
        {zonePoints.map((p,i) => <circle key={i} cx={p.x} cy={p.y} r=".16" fill="#204a56" />)}
      </g> : <g>
      <circle cx={Number(column) - 0.5} cy={Number(row) - 0.5} r={Math.max(0, Number(feet) / map.feetPerSquare)}
        fill="#438798" fillOpacity=".18" stroke="#327082" strokeWidth=".09" />
      <circle cx={Number(column) - 0.5} cy={Number(row) - 0.5} r=".35" fill="#204a56" stroke="white" strokeWidth=".08" />
      </g>}
    </svg>
    {zonePoints ? <fieldset className="flex flex-wrap items-end gap-2">
      <legend>Zone corners ({zonePoints.length}/32)</legend>
      <label>Corner X <input className={field + ' w-16'} type="number" min={0} max={map.width} step="0.1" value={cornerX} onChange={e => setCornerX(e.target.value)} /></label>
      <label>Corner Y <input className={field + ' w-16'} type="number" min={0} max={map.height} step="0.1" value={cornerY} onChange={e => setCornerY(e.target.value)} /></label>
      <button type="button" className={field} disabled={!cornerX || !cornerY || zonePoints.length >= 32} onClick={() => addCorner(Number(cornerX), Number(cornerY))}>Add corner</button>
      <button type="button" className={field} disabled={!zonePoints.length} onClick={() => { reset(); setZonePoints(zonePoints.slice(0,-1)); }}>Undo corner</button>
    </fieldset> : <>
    <div className="flex flex-wrap gap-2">
      <label>Column <input className={field + ' w-16'} type="number" min={1} max={map.width} value={column} onChange={e => setColumn(e.target.value)} /></label>
      <label>Row <input className={field + ' w-16'} type="number" min={1} max={map.height} value={row} onChange={e => setRow(e.target.value)} /></label>
      <label>Hearing radius (ft) <input className={field + ' w-20'} type="number" min={1} max={10000} value={feet} onChange={e => setFeet(e.target.value)} /></label>
    </div>
    <label className="block"><input type="checkbox" checked={walls} onChange={e => setWalls(e.target.checked)} /> Muffle through walls</label>
    </>}
    <label className="block"><input type="checkbox" checked={spirit} onChange={e => setSpirit(e.target.checked)} /> Source on spirit plane</label>
    <label className="block">Preview file <select className={field + ' max-w-full'} value={file} onChange={e => setFile(e.target.value)}>
      <option value="">Choose audio</option>{assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
    </select></label>
    <button type="button" className={field} disabled={!validShape} onClick={() => void measure()}>Check listening level</button>
    {gain !== null && <p role="status">Listening level {Math.round(gain * 100)}%</p>}
    {file && gain !== null && gain > 0 && <>
      <audio ref={audio} key={file} src={'/api/assets/audio/' + file} preload="none" muted={muted} onEnded={() => setPlaying(false)} />
      <button type="button" className={field} onClick={preview}>{playing ? 'Stop local audition' : 'Audition on this device'}</button>
    </>}
    <fieldset disabled={busy} className="space-y-2 rounded border border-moss-green/20 p-2">
      <legend>Map emitter</legend>
      <label className="block">Private name <input className={field} maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="block">Source volume <select className={field} value={volume} onChange={e => setVolume(e.target.value)}>
        {Array.from({ length: 11 }, (_, n) => <option key={n} value={n / 10}>{n * 10}%</option>)}
      </select></label>
      <label className="block"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> Enable for listeners</label>
      <label className="block"><input type="checkbox" checked={loop} onChange={e => setLoop(e.target.checked)} /> Loop source</label>
      {!loop && <label className="block">Playback window (seconds) <input type="number" min={1} max={600} className={field} value={windowSeconds} onChange={e => setWindow(e.target.value)} /></label>}
      <button type="button" className={field} disabled={!file || !name.trim() || !validShape} onClick={() => void write(false)}>Save map sound</button>
      {revision && <button type="button" className={field + ' ml-2'} onClick={() => void write(true)}>Remove map sound</button>}
    </fieldset>
    {saved && <p role="status">{saved}</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export default function MapSoundCheck({ assets }: { assets: Asset[] }) {
  const { campaign, currentMap } = useCampaign();
  const [open, setOpen] = useState(false);
  if (!campaign || !currentMap || currentMap.id !== campaign.currentMapId) return null;
  return <details className="rounded border border-moss-green/20 p-2" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer">Map sound check</summary>
    {open && <Audition key={currentMap.id} campaign={campaign} map={currentMap} assets={assets} />}
  </details>;
}
