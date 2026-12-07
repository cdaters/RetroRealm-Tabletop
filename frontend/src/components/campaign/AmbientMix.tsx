import { SoundboardPlayback } from './SoundboardPlayback';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import api from '@/services/api';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { useCampaign } from '@/contexts/CampaignContext';
import { MapListening } from './MapListening';
import type { AmbientVoice, AmbientAction, AmbientSnapshot } from '@/types/ambientVoice';
import { AmbientPlayback } from './AmbientPlayback';

interface MixState {
  voices: AmbientVoice[];
  master: number;
  clockOffset?: number;
  setMaster: (volume: number) => Promise<void>;
  change: (slot: number, revision: string | null, action: AmbientAction) => Promise<void>;
}
const Mix = createContext<MixState | null>(null);
export function useAmbientMix() { return useContext(Mix); }

export function AmbientMixProvider({ children }: { children: ReactNode }) {
  const { campaign, userRole } = useCampaign();
  const { socket, joinedEpoch } = useWebSocket();
  const id = campaign?.id;
  const [mix, setMix] = useState<{ id: string; snapshot: AmbientSnapshot; offset: number } | null>(null);
  const sequence = useRef(0);
  const invalidate = useCallback(() => { sequence.current += 1; }, []);
  const refresh = useCallback(async () => {
    const ticket = ++sequence.current;
    if (!id) return;
    const sent = performance.now();
    try {
      const snapshot = await api.ambientMix(id);
      const offset = snapshot.serverTime - (sent + performance.now()) / 2;
      if (ticket === sequence.current) setMix({ id, snapshot, offset });
    } catch {
      if (ticket === sequence.current) setMix(null);
    }
  }, [id]);
  useEffect(() => {
    void refresh();
    socket?.on('atmosphere.layers.changed', refresh);
    socket?.on('campaign.role.changed', refresh);
    socket?.on('campaign.gm.transferred', refresh);
    return () => {
      invalidate();
      socket?.off('atmosphere.layers.changed', refresh);
      socket?.off('campaign.role.changed', refresh);
      socket?.off('campaign.gm.transferred', refresh);
    };
  }, [socket, refresh, joinedEpoch, userRole, invalidate]);
  const change = useCallback(async (slot: number, revision: string | null, command: AmbientAction) => {
    if (!id) return;
    try { await api.changeAmbientVoice(id, slot, revision, command); }
    finally { await refresh(); }
  }, [id, refresh]);
  const ended = useCallback((voice: AmbientVoice) => {
    if (userRole === 'GM' && !voice.loop) void change(voice.slot, voice.revision, { action: 'stop' }).catch(() => {});
  }, [userRole, change]);
  const setMaster = async (volume: number) => {
    if (!id || !mix) return;
    try { await api.setAtmosphereMaster(id, volume, mix.snapshot.masterRevision); }
    finally { await refresh(); }
  };
  const current = mix?.id === id ? mix : null;
  const voices = current?.snapshot.voices ?? [];
  const master = current?.snapshot.master ?? 1;
  return <Mix.Provider value={{ voices, change, master, setMaster, clockOffset: current?.offset }}>
    {children}
    {id && <SoundboardPlayback key={'cue-' + id} campaignId={id} master={master} />}
    {id && <MapListening key={id} campaignId={id} master={master} />}
    {[1, 2, 3, 4].map(slot => <AmbientPlayback key={id + '/' + slot} voice={voices.find(v => v.slot === slot)} master={master}
      offset={current?.offset ?? 0} ended={ended} />)}
  </Mix.Provider>;
}
