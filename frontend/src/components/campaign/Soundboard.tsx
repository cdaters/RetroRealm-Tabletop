import { useCallback, useEffect, useRef, useState } from 'react';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { useAtmosphereMute } from '@/hooks/useAtmosphereMute';
import api from '@/services/api';
import type { Asset } from '@/types';
import type { CueCommand, CueDefinition, SoundCue } from '@/types/soundboard';
import { randomId } from '@/utils/uuid';
import { apiErrorMessage } from '@/utils/errors';

const field = 'rounded border border-moss-green/30 bg-parchment px-2 py-1';
const fresh = (): CueDefinition => ({ cueKey:randomId(), assetId:'', name:'', category:'', tags:[], favorite:false, volume:0.6, windowSeconds:30 });

function Board({ campaignId, assets }: { campaignId: string; assets: Asset[] }) {
  const [cues, setCues] = useState<SoundCue[]>([]), [filter, setFilter] = useState('');
  const [draft, setDraft] = useState<CueDefinition>(fresh), [tags, setTags] = useState('');
  const [revision, setRevision] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [editing,setEditing] = useState(false);
  const { socket,joinedEpoch } = useWebSocket();
  const muted = useAtmosphereMute(), preview = useRef<HTMLAudioElement>(null);
  const sequence = useRef(0);
  const invalidate = useCallback(() => { sequence.current += 1; }, []);
  const refresh = useCallback(async () => {
    const ticket = ++sequence.current;
    const result = await api.soundboard(campaignId);
    if (sequence.current === ticket) setCues(result.cues ?? []);
    return result.voice?.endsAt ? Math.max(50, result.voice.endsAt - result.serverTime + 30) : undefined;
  },[campaignId]);
  useEffect(() => {
    let alive = true, expiry: ReturnType<typeof setTimeout>;
    const read = () => { void refresh().then(remaining => {
      if (!alive) return;
      clearTimeout(expiry);
      if (remaining) expiry=setTimeout(read,remaining);
    }).catch(()=>{ if (alive) setMessage('Could not load the soundboard.'); }); };
    read(); socket?.on('atmosphere.soundboard.changed',read);
    const fallback=setInterval(read,30000);
    return () => { alive=false; invalidate(); clearInterval(fallback); clearTimeout(expiry); socket?.off('atmosphere.soundboard.changed',read); };
  },[socket,joinedEpoch,refresh,invalidate]);
  useEffect(()=>{ if(preview.current) preview.current.volume=draft.volume; },[draft.volume,draft.assetId,editing]);
  function prepare(cue?:SoundCue) {
    setEditing(true); setMessage('');
    setDraft(cue ? { cueKey:cue.cueKey,name:cue.name,assetId:cue.assetId ?? '',category:cue.category,
      tags:cue.tags,favorite:cue.favorite,volume:cue.volume,windowSeconds:cue.windowSeconds } : fresh());
    setRevision(cue?.revision ?? null); setTags(cue?.tags.join(', ') ?? '');
  }
  async function change(command: CueCommand) {
    if (busy) return;
    setBusy(true);setMessage('');
    try {
      await api.editSoundboard(campaignId,command);
      if (command.action==='save' || command.action==='remove') setEditing(false);
      await refresh(); setMessage(command.action==='save' ? 'Effect saved.' : command.action==='remove' ? 'Effect removed.' : command.action==='stop' ? 'Effect stopped.' : 'Effect triggered.');
    } catch(err) {setMessage(apiErrorMessage(err) || 'Could not update the soundboard.');await refresh().catch(()=>{});}
    finally {setBusy(false);}
  }
  const shown=cues.filter(c=>[c.name,c.category,...c.tags].join(' ').toLowerCase().includes(filter.trim().toLowerCase()));
  return <div className="space-y-2 py-2 text-sm">
    {!!cues.length && <label className="block">Find effect <input className={field} value={filter} onChange={e=>setFilter(e.target.value)} /></label>}
    {shown.map(cue=><div key={cue.cueKey} className="flex flex-wrap items-center gap-2">
      <button type="button" className={field} disabled={busy || !cue.assetId} onClick={()=>void change({action:'play',cueKey:cue.cueKey,revision:cue.revision})}>
        {cue.playing ? 'Replay' : 'Play'} {cue.name}</button>
      {cue.playing && <button type="button" className={field} disabled={busy} onClick={()=>void change({action:'stop',cueKey:cue.cueKey,revision:cue.revision})}>Stop {cue.name}</button>}
      <button type="button" className={field} onClick={()=>prepare(cue)}>Edit {cue.name}</button>
      {cue.favorite && <span>Favorite</span>}{cue.category && <span>{cue.category}</span>}
    </div>)}
    {!shown.length && <p>{cues.length ? 'No matching effects.' : 'Prepare a recording to trigger it during play.'}</p>}
    <button type="button" className={field} disabled={busy || cues.length >= 32} onClick={()=>prepare()}>Prepare effect</button>
    {editing && <fieldset className="space-y-2 rounded border border-moss-green/30 p-2" disabled={busy}>
      <legend>{revision ? 'Edit effect' : 'New effect'}</legend>
      <label className="block">Effect name <input className={field} maxLength={80} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})} /></label>
      <label className="block">Recording <select className={field+' max-w-full'} value={draft.assetId} onChange={e=>setDraft({...draft,assetId:e.target.value})}>
        <option value="">Choose audio</option>{assets.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>
      <label className="block">Category <input className={field} maxLength={40} value={draft.category} onChange={e=>setDraft({...draft,category:e.target.value})} /></label>
      <label className="block">Tags, separated by commas <input className={field} value={tags} onChange={e=>setTags(e.target.value)} /></label>
      <label className="block"><input type="checkbox" checked={draft.favorite} onChange={e=>setDraft({...draft,favorite:e.target.checked})} /> Favorite effect</label>
      <label className="block">Effect volume <select className={field} value={draft.volume} onChange={e=>setDraft({...draft,volume:Number(e.target.value)})}>
        {Array.from({length:11},(_,i)=><option key={i} value={i/10}>{i*10}%</option>)}</select></label>
      <label className="block">Maximum seconds <input className={field+' w-20'} type="number" min={1} max={600} value={draft.windowSeconds || ''} onChange={e=>setDraft({...draft,windowSeconds:Number(e.target.value)})} /></label>
      {draft.assetId && <label className="block">Local audition<audio className="max-w-full" ref={preview} controls preload="none" muted={muted} src={'/api/assets/audio/'+draft.assetId} /></label>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={field} disabled={!draft.name.trim() || !draft.assetId || draft.windowSeconds<1 || draft.windowSeconds>600}
          onClick={()=>void change({action:'save',definition:{...draft,tags:[...new Set(tags.split(',').map(x=>x.trim()).filter(Boolean))]},revision})}>Save effect</button>
        {revision && <button type="button" className={field} onClick={()=>void change({action:'remove',cueKey:draft.cueKey,revision})}>Remove effect</button>}
        <button type="button" className={field} onClick={()=>setEditing(false)}>Close editor</button>
      </div>
    </fieldset>}
    <p role="status">{message}</p>
  </div>;
}

export default function Soundboard({campaignId,assets}:{campaignId:string;assets:Asset[]}) {
  const [open,setOpen]=useState(false);
  return <details className="rounded border border-moss-green/20 p-2" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer">GM soundboard</summary>{open && <Board campaignId={campaignId} assets={assets}/>}
  </details>;
}
