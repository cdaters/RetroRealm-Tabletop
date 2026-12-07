import type { Token, CampaignMap } from '@/types';
import type { LightClockSnapshot, LightSource, ManagedLight } from '@/types/walls';
import { tokenCentre } from '@/utils/tokenCentre';
import { useEffect, useMemo, useState } from 'react';

export function isManagedLight(light: LightSource): light is ManagedLight {
  return 'management' in light;
}

/** Sample server time once per response; subsequent countdown ticks are local. */
const clientTimes = new WeakMap<LightClockSnapshot, number>();
function localDeadline(clock: LightClockSnapshot, now: number): number {
  const receivedAt = clientTimes.get(clock) ?? now;
  return receivedAt + (clock.deadline ?? clock.serverTime) - clock.serverTime;
}

export function burnTimeLeft(light: ManagedLight, now: number): number {
  if (light.clock?.deadline != null) return Math.max(0, localDeadline(light.clock, now) - now);
  return light.clock?.remainingRounds ?? light.management.fuel?.remainingRounds ?? light.clock?.remainingMs ?? light.management.fuel?.remainingMs ?? 0;
}

export function lightStatus(light: ManagedLight, now: number): string {
  const fuel = light.management.fuel;
  if (!fuel) return light.enabled ? 'Enabled' : 'Disabled';
  const remaining = burnTimeLeft(light, now);
  if (!remaining) return 'Exhausted';
  if (!light.clock) return remaining === (fuel.durationRounds ?? fuel.durationMs) ? 'Ready' : 'Doused';
  const paused = light.clock.roundPaused ?? (light.clock.deadline === null);
  if (!light.enabled) return paused ? 'Covered · paused' : 'Covered · burning';
  return paused ? 'Paused' : 'Burning';
}

export function useManagedLightGeometry(
  sources: LightSource[],
  tokens: Token[],
  map: Pick<CampaignMap, 'gridSize' | 'height'> | null,
  gm: boolean,
  previewPlane: 'token' | 'spirit' | null,
): LightSource[] {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!gm) return;
    const running = sources.filter(isManagedLight).flatMap((source) =>
      source.clock?.deadline != null ? [source.clock] : [],
    );
    if (running.length === 0) return;
    let timer: number | undefined;
    const schedule = () => {
      const sampledAt = Date.now();
      for (const clock of running) {
        if (!clientTimes.has(clock)) clientTimes.set(clock, sampledAt);
      }
      setNow(sampledAt);
      const deadlines = running.map((clock) => localDeadline(clock, sampledAt)).filter((deadline) => deadline > sampledAt);
      if (deadlines.length) timer = window.setTimeout(schedule, Math.min(...deadlines) - sampledAt + 5);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [sources, gm]);

  return useMemo(() => {
    if (!gm || !map || !sources.some(isManagedLight)) return sources;
    const holders = new Map(tokens.map((token) => [token.id, token]));
    return sources.flatMap((source) => {
      if (!isManagedLight(source)) return [source];
      const { tokenId, plane, fuel } = source.management;
      const holder = tokenId ? holders.get(tokenId) : undefined;
      if (tokenId && !holder) return [];
      if (previewPlane && (holder?.layer ?? plane) !== previewPlane) return [];
      if (previewPlane && holder && (!holder.visible || holder.obscured)) return [];
      const enabled = source.enabled && (!fuel || Boolean(source.clock && burnTimeLeft(source, now)));
      return [{ ...source, ...(holder ? tokenCentre(holder, map.gridSize, map.height) : {}), enabled }];
    });
  }, [sources, tokens, map, gm, previewPlane, now]);
}
