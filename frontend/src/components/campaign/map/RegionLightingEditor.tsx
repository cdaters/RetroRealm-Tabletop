import { mapGridPoint } from './mapGridPoint';
import { useState } from 'react';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { api } from '@/services/api';
import type { IlluminationPlan, IlluminationRegion } from '@/types/illumination';
import { apiErrorText } from '@/utils/errors';
import { randomId } from '@/utils/uuid';

export interface RegionMap { campaignId: string; id: string; width: number; height: number; image: string; daylight: boolean; lightingEnabled:boolean }
type Point = IlluminationRegion['points'][number];
const colors = { daylight:'#ffde80', darkness:'#27314b' };

export default function RegionLightingEditor({ map }: { map: RegionMap }) {
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<IlluminationPlan>();
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewRequest, setPreviewRequest] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [snap, setSnap] = useState(false);
  const [rectangleStart, setRectangleStart] = useState<Point | null>(null);
  const [shape, setShape] = useState<'polygon' | 'rectangle'>('polygon');
  const [message, setMessage] = useState('');
  const [corner, setCorner] = useState<Point>({ x:0, y:0 });
  const regions = plan?.regions ?? [];
  const active = regions.find(r => r.id === selected);
  function change(rows: IlluminationRegion[]) {
    if (plan) { setPreviewRequest(null); setReviewed(false); setDirty(true); setPlan({ ...plan, regions:rows }); setMessage('Unsaved changes'); }
  }
  function edit(patch: Partial<IlluminationRegion>) {
    change(regions.map(r => r.id === selected ? { ...r, ...patch } : r));
  }
  function addPoint(p: Point) {
    if (!active) return;
    if (shape === 'rectangle') {
      if (!rectangleStart) { setRectangleStart(p); return; }
      if (rectangleStart.x === p.x || rectangleStart.y === p.y) {
        setMessage('Choose a diagonally opposite corner.');
        return;
      }
      edit({ points: [rectangleStart, { x: p.x, y: rectangleStart.y }, p, { x: rectangleStart.x, y: p.y }] });
      setRectangleStart(null);
    } else if (active.points.length < 32) edit({ points:[...active.points,p] });
  }
  async function load() {
    setOpen(true); setDirty(false); setReviewed(false); setRectangleStart(null); setShape('polygon'); setPreviewRequest(null); setBusy(true); setPlan(undefined); setMessage('');
    try {
      const result = await api.illuminationPlan(map.campaignId,map.id);
      setPlan(result); setSelected(result.regions[0]?.id ?? '');
    } catch (error) { setMessage(apiErrorText(error) ?? 'Could not load this map’s lighting plan.'); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!plan) return;
    setBusy(true);
    try { setPlan(await api.saveIlluminationPlan(map.campaignId,map.id,plan)); setDirty(false); setReviewed(false); setPreviewRequest(null); setMessage('Lighting plan saved.'); }
    catch (error) { setMessage(apiErrorText(error) ?? 'Could not save this lighting plan.'); }
    finally { setBusy(false); }
  }
  async function present(action: 'apply' | 'apply-with-players' | 'withdraw') {
    if (!plan) return;
    setBusy(true);
    try {
      setPlan(await api.setDisplayIllumination(map.campaignId, map.id, action, plan.revision, plan.presentationVersion ?? 0));
      setMessage(action === 'apply-with-players' ? 'Reviewed lighting is live on the paired display and personal sight views.' : action === 'apply' ? 'Reviewed lighting is live on the paired display.' : 'The display follows the map default.');
    } catch (error) {
      setReviewed(false);
      setMessage(apiErrorText(error) ?? 'Could not update the display lighting.');
    } finally { setBusy(false); }
  }
  return <>
    <Button size="sm" variant="secondary" onClick={() => void load()}>Plan lighting regions</Button>
    <Modal open={open} onClose={() => setOpen(false)} closeDisabled={busy} title="Regional lighting plan" size="lg">
      <p className="mb-2 text-sm">Later regions take precedence where shapes overlap. The map default is {map.daylight ? 'daylight' : 'darkness'}.</p>
      {plan && <fieldset disabled={busy} className="space-y-3">
        <svg viewBox={`0 0 ${map.width} ${map.height}`} role="img" aria-label="Lighting region preview" className="block max-h-80 w-full rounded border border-ink/20 bg-paper"
          onClick={event => {
            const p = mapGridPoint(event.currentTarget, event.clientX, event.clientY, map.width, map.height);
            const precision = snap ? 1 : 10;
            if (p) addPoint({x:Math.round(p.x*precision)/precision,y:Math.round(p.y*precision)/precision});
          }}>
          {map.image && <image href={map.image} width={map.width} height={map.height} preserveAspectRatio="none" />}
          <rect width={map.width} height={map.height} fill={map.daylight ? colors.daylight : colors.darkness} opacity=".25" />
          <g opacity=".75">{regions.map(r => <polygon key={r.id} points={r.points.map(p => p.x+','+p.y).join(' ')} fill={colors[r.light]} stroke={r.id===selected ? '#20c8bc' : '#858585'} strokeWidth={2} vectorEffect="non-scaling-stroke" />)}</g>
          {rectangleStart && <circle cx={rectangleStart.x} cy={rectangleStart.y} r={Math.min(map.width,map.height)/100} fill="#20c8bc" />}
          {active?.points.map((p,i) => <circle key={i} cx={p.x} cy={p.y} r={Math.min(map.width,map.height)/120} fill="#20c8bc" />)}
        </svg>
        <div className="flex flex-wrap items-end gap-2">
          <label>Region<select className="input-cozy block" value={selected} onChange={e => { setRectangleStart(null); setSelected(e.target.value); }}>
            {!regions.length && <option value="">No regions</option>}
            {regions.map((r,i) => <option key={r.id} value={r.id}>{i+1}. {r.name}</option>)}
          </select></label>
          <Button size="sm" disabled={regions.length>=24} onClick={() => {
            const r:IlluminationRegion={id:randomId(),name:'Region '+(regions.length+1),light:'darkness',points:[]};
            setRectangleStart(null); change([...regions,r]); setSelected(r.id);
          }}>Add region</Button>
        </div>
        {active && <>
          <label className="block">Region name<input className="input-cozy block" value={active.name} maxLength={80} onChange={e => edit({name:e.target.value})} /></label>
          <label className="block">Ambient light<select className="input-cozy block" value={active.light} onChange={e => edit({light:e.target.value as IlluminationRegion['light']})}>
            <option value="darkness">Indoor darkness</option><option value="daylight">Outdoor daylight</option>
          </select></label>
          <label>Draw shape<select className="input-cozy block" value={shape} onChange={e => {
            setRectangleStart(null); setShape(e.target.value === 'rectangle' ? 'rectangle' : 'polygon');
          }}><option value="polygon">Polygon</option><option value="rectangle">Rectangle</option></select></label>
          <label><input type="checkbox" checked={snap} onChange={e => setSnap(e.target.checked)} /> Snap map clicks to grid</label>
          <p className="text-sm">{shape === 'rectangle'
            ? 'Choose opposite corners to replace this region with a rectangle.'
            : 'Choose three or more corners in order.'} You can also enter grid coordinates from the upper left.</p>
          <div className="flex flex-wrap items-end gap-2">
            {(['x','y'] as const).map(axis => <label key={axis}>Corner {axis.toUpperCase()}<input className="input-cozy block w-20" type="number" min={0} max={axis==='x'?map.width:map.height} step=".1" value={corner[axis]}
              onChange={e=>setCorner({...corner,[axis]:Number(e.target.value)})} /></label>)}
            <Button size="sm" disabled={shape==='polygon' && active.points.length>=32} onClick={()=>addPoint(corner)}>Add corner</Button>
            <Button size="sm" disabled={!active.points.length} onClick={()=>edit({points:active.points.slice(0,-1)})}>Undo last corner</Button>
          </div>
          <p className="text-sm">{active.points.length} corners {active.points.map(p=>'('+p.x+', '+p.y+')').join(' ')}</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={active===regions[regions.length-1]} onClick={()=>change([...regions.filter(r=>r.id!==selected),active])}>Give highest priority</Button>
            <Button size="sm" variant="secondary" onClick={()=>{setRectangleStart(null); const remaining=regions.filter(r=>r.id!==selected);change(remaining);setSelected(remaining[0]?.id??'');}}>Remove region</Button>
          </div>
        </>}
        <Button size="sm" disabled={!!rectangleStart || regions.some(r=>!r.name.trim()||r.points.length<3)} onClick={()=>void save()}>Save lighting plan</Button>
        {map.lightingEnabled && <Button size="sm" variant="secondary" disabled={dirty || !!rectangleStart} onClick={()=>{setReviewed(false);setPreviewRequest(previewRequest ? null : randomId());}}>
          {previewRequest ? 'Close party preview' : 'Preview saved party lighting'}
        </Button>}
        {previewRequest && <figure className="rounded border border-ink/20 bg-ink p-2">
          <img alt="Party sight with the saved lighting plan" className="mx-auto max-h-72 object-contain"
            src={`/api/campaigns/${map.campaignId}/maps/${map.id}/illumination-plan/party-view?revision=${plan.revision}&snapshot=${previewRequest}`}
            onLoad={()=>setReviewed(true)} onError={()=>{setReviewed(false);setPreviewRequest(null);setMessage('Could not load this preview. Reopen the saved lighting plan.');}} />
        </figure>}
        <p className="text-sm">{plan.appliedRevision != null ? `Paired display uses saved revision ${plan.appliedRevision}.` : 'Paired display uses the map default.'}</p>
        {map.lightingEnabled && <Button size="sm" disabled={!reviewed || dirty || !!rectangleStart || !plan.revision || (plan.revision===plan.appliedRevision && !plan.includePersonalViews)} onClick={()=>void present('apply')}>Apply reviewed lighting to paired display</Button>}
        {map.lightingEnabled && <Button size="sm" variant="secondary" disabled={!reviewed || dirty || !!rectangleStart || !plan.revision || (plan.revision===plan.appliedRevision && plan.includePersonalViews)} onClick={()=>void present('apply-with-players')}>Apply to display and personal sight views</Button>}
        {plan.includePersonalViews && <p className="text-sm">Players see the approved lighting as they move on the campaign map. My sight opens a second read-only view.</p>}
        {plan.appliedRevision != null && <Button size="sm" variant="secondary" disabled={dirty} onClick={()=>void present('withdraw')}>{plan.includePersonalViews ? 'End regional presentation' : 'Restore map default on display'}</Button>}
      </fieldset>}
      <p role="status" className="mt-2 text-sm">{busy ? 'Working…' : message}</p>
    </Modal>
  </>;
}
