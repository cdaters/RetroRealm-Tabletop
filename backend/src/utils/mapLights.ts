import type { LightClockSnapshot, LightSource, ManagedLight } from '../types/walls';
import { tokenCentre, type CentredToken } from './tokenCentre';

export type StoredLight = LightSource | ManagedLight;
export type MapLightData = {
  lights: unknown;
  tokens: unknown;
  width: number;
  height: number;
  gridSize: number;
};

type LightHolder = CentredToken & {
  id: string;
  layer?: 'token' | 'spirit';
  visible?: boolean;
  obscured?: boolean;
};

export function readLights(lights: unknown): StoredLight[] {
  return Array.isArray(lights) ? lights as StoredLight[] : [];
}

export function isManagedLight(light: StoredLight): light is ManagedLight {
  return light != null && typeof light === 'object' && 'management' in light;
}

export function legacyLights(lights: unknown): LightSource[] {
  return readLights(lights).filter((light) => !isManagedLight(light));
}

export function managedLights(lights: unknown): ManagedLight[] {
  return readLights(lights).filter(isManagedLight);
}

/** UVTT carries fixed material geometry. Timed geometry arrives switched off. */
export function uvttLights(lights: unknown): LightSource[] {
  return readLights(lights).flatMap((light) => {
    if (!isManagedLight(light)) return [light];
    if (light.management.tokenId || light.management.plane === 'spirit') return [];
    const { id, x, y, brightRadius, dimRadius, color, enabled } = light;
    return [{ id, x, y, brightRadius, dimRadius, color, enabled: enabled && !light.management.fuel }];
  });
}

export function lightHolders(tokens: unknown): Map<string, LightHolder> {
  return new Map((Array.isArray(tokens) ? tokens as LightHolder[] : []).map((token) => [token.id, token]));
}

export function clockRemaining(clock: Pick<LightClockSnapshot, 'deadline' | 'remainingMs' | 'remainingRounds'>, now: number): number {
  if (clock.remainingRounds !== undefined) return clock.remainingRounds;
  return clock.deadline === null ? clock.remainingMs : Math.max(0, clock.deadline - now);
}

/** A portable emitter uses the committed token from this same map read. */
export function lightsForMap(
  map: MapLightData,
  clocks: ReadonlyMap<string, LightClockSnapshot>,
  gm: boolean,
  spiritVisible: boolean,
  now: number
): StoredLight[] {
  const list = readLights(map.lights);
  const holders = list.some(isManagedLight) ? lightHolders(map.tokens) : undefined;
  return list.flatMap((light): StoredLight[] => {
    if (!isManagedLight(light)) return gm || light.enabled ? [light] : [];
    const { management } = light;
    const holder = management.tokenId ? holders?.get(management.tokenId) : undefined;
    const point = holder ? tokenCentre(holder, map.gridSize, map.height) : { x: light.x, y: light.y };
    const clock = management.fuel?.clockId ? clocks.get(management.fuel.clockId) : undefined;
    const supplied = !management.fuel || !!clock && clockRemaining(clock, now) > 0;
    if (gm) return [{ ...light, ...point, ...(clock ? { clock } : {}) }];

    const plane = holder ? holder.layer ?? 'token' : management.plane;
    if ((!holder && management.tokenId) || (holder && (!holder.visible || holder.obscured))) return [];
    if (plane !== (spiritVisible ? 'spirit' : 'token') || !light.enabled || !supplied) return [];

    // Explicit projection: a renderer receives no holder, fuel, clock or name.
    const { id, color, brightRadius, dimRadius } = light;
    return [{ id, ...point, color, brightRadius, dimRadius, enabled: true }];
  });
}

export function detachDeletedHolder(map: MapLightData, tokenId: string): StoredLight[] {
  const holder = lightHolders(map.tokens).get(tokenId);
  return readLights(map.lights).map((light) => {
    if (!holder || !isManagedLight(light) || light.management.tokenId !== tokenId) return light;
    const { management } = light;
    return {
      ...light,
      ...tokenCentre(holder, map.gridSize, map.height),
      enabled: false,
      management: {
        ...management,
        tokenId: null,
        plane: holder.layer ?? 'token',
        revision: management.revision + 1,
        ...(management.fuel ? { fuel: { ...management.fuel, remainingMs: 0, ...(management.fuel.durationRounds ? { remainingRounds: 0 } : {}), clockId: null } } : {}),
      },
    };
  });
}
