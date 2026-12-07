import { placeVoices } from '@/utils/placeAudioVoices';
import { useEffect, useState } from 'react';
import { useWebSocket } from '@/contexts/WebSocketContext';
import api from '@/services/api';
import type { HeardVoice } from '@/types/ambientVoice';
import { AmbientPlayback } from './AmbientPlayback';

const empty = (): (HeardVoice | undefined)[] => Array.from({ length: 4 });
const finished = () => { /* A positional one-shot follows its server playback window. */ };

export function MapListening({ campaignId, master }: { campaignId: string; master: number }) {
  const { socket, joinedEpoch } = useWebSocket();
  const [mix, setMix] = useState<{ voices: (HeardVoice | undefined)[]; offset: number }>({ voices: empty(), offset: 0 });
  useEffect(() => {
    let alive = true, fetching = false, pending = false;
    let timer: ReturnType<typeof setTimeout>, expiry: ReturnType<typeof setTimeout>;
    let due = Infinity;
    function schedule(delay: number) {
      const at = performance.now() + delay;
      if (at >= due) return;
      due = at;
      clearTimeout(timer);
      timer = setTimeout(refresh, delay);
    }
    async function refresh() {
      if (!alive) return;
      due = Infinity;
      if (fetching) { pending = true; return; }
      fetching = true;
      const sent = performance.now();
      try {
        const reply = await api.mapHearing(campaignId);
        if (!alive) return;
        const offset = reply.serverTime - (sent + performance.now()) / 2;
        setMix(old => {
          const stable = reply.voices.map(voice => {
            const same = old.voices.find(item => item?.mediaUrl === voice.mediaUrl);
            return same && same.volume === voice.volume && same.endsAt === voice.endsAt ? same : voice;
          });
          const voices = placeVoices(old.voices, stable);
          const clock = Math.abs(offset - old.offset) < 50 ? old.offset : offset;
          return clock === old.offset && voices.every((voice, i) => voice === old.voices[i]) ? old : { voices, offset: clock };
        });
        clearTimeout(expiry);
        const end = Math.min(...reply.voices.map(v => v.endsAt ?? Infinity));
        if (Number.isFinite(end)) expiry = setTimeout(refresh, Math.max(40, end - reply.serverTime + 5));
      } catch {
        if (alive) setMix({ voices: empty(), offset: 0 });
      } finally {
        fetching = false;
        if (alive) schedule(pending ? 60 : 3000);
        pending = false;
      }
    }
    // Only committed positions enter the server projection. A quiet three-second recheck
    // covers concealed changes that deliberately do not generate a player socket event.
    const changed = () => { if (fetching) pending = true; else schedule(60); };
    const moved = (move: { dragging?: boolean }) => { if (!move.dragging) changed(); };
    const events = ['map.changed', 'spirit_layer.toggled', 'spirit_layer.token.toggled', 'campaign.role.changed', 'campaign.gm.transferred'];
    for (const event of events) socket?.on(event, changed);
    socket?.on('token.moved', moved);
    void refresh();
    return () => {
      alive = false; clearTimeout(timer); clearTimeout(expiry);
      for (const event of events) socket?.off(event, changed);
      socket?.off('token.moved', moved);
    };
  }, [campaignId, socket, joinedEpoch]);
  return <>{mix.voices.map((voice, index) => <AmbientPlayback key={index} voice={voice} offset={mix.offset} master={master} ended={finished} />)}</>;
}
