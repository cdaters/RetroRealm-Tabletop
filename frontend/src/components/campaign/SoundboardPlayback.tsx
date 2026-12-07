import { useCallback, useEffect, useState } from 'react';
import { useWebSocket } from '@/contexts/WebSocketContext';
import api from '@/services/api';
import type { HeardVoice } from '@/types/ambientVoice';
import { AmbientPlayback } from './AmbientPlayback';

const ended = () => { /* The server enforces the cue's deadline independently of this browser. */ };

export function SoundboardPlayback({ campaignId, master }: { campaignId: string; master: number }) {
  const { socket, joinedEpoch } = useWebSocket();
  const [mix, setMix] = useState<{voice?: HeardVoice; offset:number}>({ offset:0 });
  const clear = useCallback(() => setMix({ offset:0 }), []);
  useEffect(() => {
    let live = true, ticket = 0;
    let expiry: ReturnType<typeof setTimeout>;
    async function refresh() {
      const version = ++ticket, sent = performance.now();
      try {
        const result = await api.soundboard(campaignId);
        if (!live || version !== ticket) return;
        clearTimeout(expiry);
        const offset = result.serverTime - (performance.now()+sent)/2;
        setMix(old => old.voice?.mediaUrl === result.voice?.mediaUrl ? old : {voice:result.voice ?? undefined,offset});
        if (result.voice?.endsAt) expiry = setTimeout(refresh,Math.max(10,result.voice.endsAt-(performance.now()+offset)+5));
      } catch { if (live && version === ticket) clear(); }
    }
    const events = ['atmosphere.soundboard.changed','campaign.gm.transferred','campaign.role.changed'];
    for (const e of events) socket?.on(e, refresh);
    void refresh();
    const fallback = setInterval(refresh,30000);
    return () => { live=false; clearInterval(fallback); clearTimeout(expiry); for (const e of events) socket?.off(e,refresh); };
  },[campaignId,socket,joinedEpoch,clear]);
  return <AmbientPlayback voice={mix.voice} offset={mix.offset} master={master} ended={ended} />;
}
