import { useCallback, useEffect, useState } from 'react';
import api from '@/services/api';
import type { Asset } from '@/types';
import type { SavedSoundscape, SceneCommand } from '@/types/soundscape';
import { apiErrorMessage } from '@/utils/errors';
import { randomId } from '@/utils/uuid';

const field='rounded border border-moss-green/30 bg-parchment px-2 py-1';
function Scenes({campaignId,mapId,assets}:{campaignId:string;mapId:string;assets:Asset[]}) {
  const [scenes,setScenes]=useState<SavedSoundscape[]>([]),[selected,setSelected]=useState('');
  const [name,setName]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const load=useCallback(async()=>{
    const result=await api.soundscapes(campaignId,mapId);
    setScenes(result.soundscapes);
  },[campaignId,mapId]);
  useEffect(()=>{void load().catch(()=>setMessage('Could not load the saved soundscapes.'));},[load]);
  const active=scenes.find(s=>s.sceneKey===selected),mix=active?.mix;
  async function run(cmd:SceneCommand) {
    setBusy(true);setMessage('');
    try {
      await api.changeSoundscape(campaignId,mapId,cmd);await load();
      setSelected(cmd.action==='remove' ? '' : cmd.sceneKey);
      if (cmd.action==='capture') setName('');
      setMessage(cmd.action==='capture' ? 'Current mix saved.' : cmd.action==='apply' ? 'Soundscape applied.' : 'Soundscape removed.');
    } catch(err){setMessage(apiErrorMessage(err) || 'Could not change this soundscape.');await load().catch(()=>{});}
    finally {setBusy(false);}
  }
  const recording=(id:string)=>assets.find(a=>a.id===id)?.name ?? 'Recording';
  return <fieldset className="space-y-2 py-2 text-sm" disabled={busy}>
    <label className="block">New soundscape name <input className={field} maxLength={80} value={name} onChange={e=>setName(e.target.value)} /></label>
    <button className={field} type="button" disabled={!name.trim() || scenes.length>=12} onClick={()=>void run({action:'capture',name,sceneKey:randomId(),revision:null})}>Save current mix</button>
    <label className="block">Review soundscape <select className={field} value={selected} onChange={e=>{setSelected(e.target.value);setMessage('');}}>
      <option value="">Choose a saved mix</option>{scenes.map(s=><option key={s.sceneKey} value={s.sceneKey}>{s.name}</option>)}
    </select></label>
    {active && <>
      {mix ? <div className="rounded border border-moss-green/20 p-2">
        <p>Table volume {Math.round(mix.master*100)}% · Weather {mix.effect ?? 'clear'}</p>
        <p>Music · {mix.music ? recording(mix.music.assetId)+(mix.music.playing ? ' (playing)' : ' (held)') : 'None'}</p>
        {mix.layers.map(l=><p key={l.slot}>Layer {l.slot} · {recording(l.assetId)} · {Math.round(l.volume*100)}% · {l.loop ? 'Loop' : 'Once'} · {l.fadeMs} ms fade · {l.playing ? 'Playing' : 'Held'}</p>)}
        {mix.sources.map(s=><p key={s.sourceKey}>{s.zonePoints ? 'Zone' : 'Map sound'} · {s.name} · {Math.round(s.volume*100)}% · {s.playing ? 'Playing' : 'Held'}</p>)}
        <p className="mt-2">Applying replaces the map sounds, music, ambience and weather with this mix and restarts its playing tracks.</p>
        <button className={field} type="button" onClick={()=>void run({action:'apply',sceneKey:active.sceneKey,revision:active.revision})}>Apply reviewed mix</button>
      </div> : <p>A recording is unavailable. Capture a new mix to replace it.</p>}
      <button className={field} type="button" onClick={()=>void run({action:'capture',name:active.name,sceneKey:active.sceneKey,revision:active.revision})}>Update from current mix</button>
      <button className={field+' ml-2'} type="button" onClick={()=>void run({action:'remove',sceneKey:active.sceneKey,revision:active.revision})}>Remove soundscape</button>
    </>}
    <p role="status">{message}</p>
  </fieldset>;
}
export default function SavedSoundscapes(props:{campaignId:string;mapId:string;assets:Asset[]}) {
  const [open,setOpen]=useState(false);
  return <details className="rounded border border-moss-green/20 p-2" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer">Saved soundscapes</summary>{open && <Scenes key={props.mapId} {...props} />}
  </details>;
}
