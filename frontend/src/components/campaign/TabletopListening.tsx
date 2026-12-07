import { useEffect, useState } from 'react';
import { useAtmosphereMute, toggleAtmosphereMute } from '@/hooks/useAtmosphereMute';
import type { HeardVoice } from '@/types/ambientVoice';
import { AmbientPlayback } from './AmbientPlayback';
import { placeVoices } from '@/utils/placeAudioVoices';
import { SpeakerControls } from './SpeakerControls';

interface Mix { voices:HeardVoice[]; master:number; serverTime:number }
const ended = () => {}; // The server owns the playback clock.

function PairedMix({campaignId,controls}:{campaignId:string;controls:boolean}) {
  const [mix,setMix] = useState<{voices:(HeardVoice|undefined)[];master:number;offset:number}|null>(null);
  const [message,setMessage] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const key = sessionStorage.getItem('tabletop:'+campaignId);
        if (!key) throw new Error();
        const before = Date.now();
        const response = await fetch('/api/campaigns/'+campaignId+'/tabletop/audio',{
          headers:{Authorization:'Bearer '+key},credentials:'same-origin',cache:'no-store',signal:abort.signal,
        });
        if (!response.ok) throw new Error();
        const next:Mix = await response.json();
        if (abort.signal.aborted) return;
        const offset = next.serverTime-(before+Date.now())/2;
        setMix(prior=>({master:next.master,offset,voices:placeVoices(prior?.voices ?? Array.from({length:10}),next.voices)}));
        setMessage('');
      } catch {
        if (abort.signal.aborted) return;
        setMix(null);
        setMessage('Room audio disconnected');
      }
      timer = setTimeout(()=>void refresh(),1000);
    }
    void refresh();
    return () => { abort.abort(); clearTimeout(timer); };
  },[campaignId]);
  return <>
    {mix?.voices.map((voice,slot)=><AmbientPlayback key={slot} voice={voice} offset={mix.offset} master={mix.master} ended={ended}/>)}
    {controls && message && <span role="status">{message}</span>}
  </>;
}

export function TabletopListening({campaignId,controls,connected}:{campaignId:string;controls:boolean;connected:boolean}) {
  const preference = 'tabletop:'+campaignId+':audio';
  const [on,setOn] = useState(()=>sessionStorage.getItem(preference)==='on');
  function toggleListening() {
    if (on) sessionStorage.removeItem(preference);
    else sessionStorage.setItem(preference,'on');
    setOn(!on);
  }
  const muted = useAtmosphereMute();
  return <>
    {on && connected && <PairedMix campaignId={campaignId} controls={controls}/>}
    {controls && <>
      <button aria-pressed={on} onClick={toggleListening}>{on?'Stop room audio':'Play room audio'}</button>
      {on && <>
        <button onClick={toggleAtmosphereMute}>{muted?'Unmute this display':'Mute this display'}</button>
        <SpeakerControls/>
      </>}
    </>}
  </>;
}
