import { useState } from 'react';
import type { useTabletopScale } from '@/hooks/useTabletopScale';
import { measureDisplay } from '@/utils/tabletopScale';

const guideWidth = 200;
type Scale = ReturnType<typeof useTabletopScale>;

export function TabletopScaleControls({scale}: {scale: Scale}) {
  const {active, profiles, viewport} = scale;
  const [editing, setEditing] = useState(false);
  const [method, setMethod] = useState('guide');
  const [name, setName] = useState('');
  const [measured, setMeasured] = useState('');
  const [square, setSquare] = useState('25.4');
  const profile = measureDisplay(name, Number(measured), method === 'guide' ? guideWidth : viewport.width, viewport.pixelRatio, Number(square));
  function edit() {
    setName(active?.name ?? 'Tabletop TV');
    setSquare(String(active?.squareMm ?? 25.4));
    setMeasured('');
    setMethod('guide');
    setEditing(true);
  }
  return <details className="relative text-sm">
    <summary className="cursor-pointer">Map scale</summary>
    <div className="absolute right-0 top-full z-10 mt-2 grid w-72 max-w-[85vw] gap-3 rounded bg-surface-light p-3 text-ink shadow">
      <label>Display profile
        <select className="block w-full bg-surface text-ink" value={active?.name ?? ''} onChange={e=>{scale.select(e.target.value);setEditing(false);}}>
          <option value="">Fit to screen</option>
          {profiles.map(p=><option key={p.name} value={p.name}>{p.name}</option>)}
        </select>
      </label>
      {active && !editing && <p>One map square is {active.squareMm} mm on {active.name}.</p>}
      {!editing ? <button onClick={edit}>{active?'Recalibrate display':'Calibrate display'}</button> : <form className="grid gap-3" onSubmit={e=>{
        e.preventDefault(); if (profile) { scale.save(profile); setEditing(false); }
      }}>
        <label>Display name<input className="block w-full bg-surface text-ink" required maxLength={64} value={name} onChange={e=>setName(e.target.value)}/></label>
        <label>Measure with a ruler<select className="block w-full bg-surface text-ink" value={method} onChange={e=>{setMethod(e.target.value);setMeasured('');}}>
          <option value="guide">On-screen guide</option><option value="width">Visible map width</option>
        </select></label>
        {method === 'guide'
          ? <div aria-label="Measurement guide" className="h-3 border-x-2 border-b-2 border-current" style={{width:guideWidth}}/>
          : <p>Measure the visible map area from its left edge to its right edge. In fullscreen this is the display’s picture width.</p>}
        <label>Measured width (mm)<input className="block w-full bg-surface text-ink" required type="number" min="0.01" step="any" value={measured} onChange={e=>setMeasured(e.target.value)}/></label>
        <label>Map square (mm)<input className="block w-full bg-surface text-ink" required type="number" min="0.01" step="any" value={square} onChange={e=>setSquare(e.target.value)}/></label>
        <div className="flex justify-between"><button type="button" onClick={()=>setEditing(false)}>Cancel</button><button disabled={!profile}>Save calibration</button></div>
      </form>}
    </div>
  </details>;
}
