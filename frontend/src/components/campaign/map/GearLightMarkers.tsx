import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Flame, Lamp, LampDesk } from 'lucide-react';
import { socketClient } from '@/services/socket';
import api from '@/services/api';
import type { Token } from '@/types';
import { tokenCentre } from '@/utils/tokenCentre';
import type { DoorViewer } from './doorAccess';

interface Props {
  actorId: string;
  campaign: string;
  map: string;
  token: Token;
  height: number;
  gridSize: number;
  zoom: number;
  pan: { x: number; y: number };
  gm: boolean;
  fogEnabled: boolean;
  viewer: () => DoorViewer;
  open: (id: string) => void;
}

/** Mark only items returned by the same token-scoped projection as the panel.
 * Recheck live fog and sight before painting previously fetched ground points. */
export function GearLightMarkers({ actorId, campaign, map, token, height, gridSize, zoom, pan, gm, fogEnabled, viewer, open }: Props) {
  const query = useQuery({
    queryKey: ['gear-lights', campaign, map, token.id, actorId, gm],
    queryFn: () => api.getGearLights(campaign, map, token.id),
    refetchInterval: 10000, retry: false,
  });
  const refetch = query.refetch;
  useEffect(() => socketClient.onSoloRound(update => {
    if (update.campaignId === campaign && update.round !== undefined) void refetch();
  }), [campaign, refetch]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const data = query.data;
    if (!data) return;
    const localNow = Date.now();
    const deadlines = data.sources.flatMap(source => source.deadline == null ? []
      : [query.dataUpdatedAt + source.deadline - data.serverTime]).filter(at => at > localNow);
    if (!deadlines.length) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(...deadlines) - localNow + 1);
    return () => window.clearTimeout(timer);
  }, [query.data, query.dataUpdatedAt, now]);
  if (query.isError || !query.data?.sources.length) return null;
  const visibility = gm ? undefined : viewer();
  const center = tokenCentre(token, gridSize, height);
  let carried = 0;
  const groundStacks = new Map<string, number>();
  return <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-label="Carried Light on the map">
    {query.data.sources.map(source => {
      const pos = source.held ? center : source.position;
      if (!pos || (!source.held && source.position?.plane !== token.layer)) return null;
      if (visibility && !source.held) {
        const cell = Math.floor(pos.y / gridSize) * (visibility.fog?.grid.fogCols ?? 0) + Math.floor(pos.x / gridSize);
        if ((fogEnabled && !visibility.fog?.isRevealed(cell)) || !visibility.canSee(pos.x, pos.y)) return null;
      }
      const key = pos.x + ',' + pos.y;
      const index = source.held ? carried++ : groundStacks.get(key) ?? 0;
      if (!source.held) groundStacks.set(key, index + 1);
      const size = source.held ? 18 : 28;
      const style = {
        left: pos.x * zoom + pan.x + index * size + (source.held ? gridSize * zoom / 4 : 0),
        top: pos.y * zoom + pan.y + (source.held ? gridSize * zoom / 4 : 0),
        width: size, height: size,
      };
      const elapsed = Math.max(0, now - query.dataUpdatedAt);
      const remaining = source.remainingRounds ?? (source.deadline == null ? source.remainingMs : source.deadline - query.data!.serverTime - elapsed);
      const burning = source.lit && remaining > 0;
      const state = remaining <= 0 ? 'spent' : !burning ? 'out' : source.enabled ? 'burning' : 'covered';
      const label = `${source.name}, ${state}, ${source.held ? 'carried' : 'on the ground'}`;
      const Icon = source.kind === 'torch' ? Flame : burning && !source.enabled ? LampDesk : Lamp;
      const chip = 'absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-ink/50 bg-paper shadow-sm ' +
        (burning && source.enabled ? 'text-warning-ink' : 'text-ink');
      return source.held ? <span key={source.id} role="img" aria-label={label} className={chip} style={style}><Icon size={13} /></span>
        : <button key={source.id} type="button" aria-label={label} title={label} className={chip + ' pointer-events-auto focus-visible:ring-2'}
          style={style} onClick={() => open(source.id)} onContextMenu={e => { e.preventDefault(); open(source.id); }}><Icon size={18} /></button>;
    })}
  </div>;
}
