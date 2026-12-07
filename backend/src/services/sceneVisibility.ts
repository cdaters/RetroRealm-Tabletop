import { sceneAudience } from './sceneAudience';
import { pathAudience, pathVersionKey, pathVersions } from './pathTerrain';
import { createHash } from 'node:crypto';
import { loadLightClocks } from './lightClocks';
import type { Map as MapRow, Prisma } from '@prisma/client';
import type { FogState, WallSegment, LightClockSnapshot } from '../types/walls';
import { lightsForMap } from '../utils/mapLights';
import { readTokens } from '../utils/prisma-json';
import { computeVisibility, isPointVisible } from '../utils/raycasting';
import { tokenCentre } from '../utils/tokenCentre';
import { tokenSentTo } from '../utils/tokenMask';
import { tierAt, type Viewer, type Lit, type AmbientLight } from '../utils/visibilityRule';
import { doorBesideRevealed } from '../utils/doorFog';
import { loadFogState, fogFits } from '../websocket/shared';
import { regionalAmbient } from '../validators/illuminationPlan';

export const approvedLighting = {
  select: { presentationVersion: true, appliedRevision: true, appliedRegions: true, includePersonalViews: true },
} as const;

export function playerAmbient(map: Pick<MapRow, 'globalIllumination' | 'gridSize'> & {
  illuminationPlan?: { appliedRevision: number | null; appliedRegions: unknown; includePersonalViews: boolean } | null
}): AmbientLight {
  const plan = map.illuminationPlan;
  return plan?.includePersonalViews && plan.appliedRevision !== null
    ? regionalAmbient(map, plan.appliedRegions) : map.globalIllumination;
}

/** Party displays and individual seats use the same plane, fog and illumination decisions. */
export function sceneVisibility(map: MapRow, spirit: boolean, ambient: AmbientLight, clocks: ReadonlyMap<string, LightClockSnapshot>, playerId?: string, onlyToken?: string, now = Date.now()) {
  const width = map.width * map.gridSize,
    height = map.height * map.gridSize;
  const { tokens, party, controls } = sceneAudience(readTokens(map.tokens), spirit, playerId, onlyToken);
  const walls = (Array.isArray(map.wallSegments) ? map.wallSegments : []) as unknown as WallSegment[];
  const viewers: Viewer[] = map.lightingEnabled
    ? party
        .filter((t) => t.visionEnabled !== false)
        .map((t) => {
          const p = tokenCentre(t, map.gridSize, map.height);
          return {
            cx: p.x,
            cy: p.y,
            sight: computeVisibility(p, walls, width, height, 0),
            darkvisionPx: (t.sightRadius ?? 0) * map.gridSize,
            selfPx: (Math.max(t.size.width, t.size.height) * map.gridSize) / 2,
          };
        })
    : [];
  const lights: Lit[] = map.lightingEnabled
    ? lightsForMap(map, clocks, false, spirit, now)
        .filter((l) => l.enabled && l.dimRadius > 0)
        .map((l) => ({
          cx: l.x,
          cy: l.y,
          brightPx: l.brightRadius * map.gridSize,
          dimPx: l.dimRadius * map.gridSize,
          reach: computeVisibility(l, walls, width, height, l.dimRadius * map.gridSize),
        }))
    : [];
  const fog = map.fogEnabled && fogFits(map) ? loadFogState(map, map.fogData as unknown as FogState) : null;
  const revealed = (x: number, y: number) =>
    !map.fogEnabled ||
    !!fog?.revealed[Math.floor(y / map.gridSize) * map.width + Math.floor(x / map.gridSize)];
  const seesPoint = (x: number, y: number) => revealed(x, y) &&
    (!map.lightingEnabled || tierAt({ x, y }, viewers, lights, ambient, isPointVisible) !== 'dark');
  const shown = tokens
    .filter((t) => {
      const pt = tokenCentre(t, map.gridSize, map.height);
      return seesPoint(pt.x, pt.y);
    })
    .map((t) => tokenSentTo(t, controls(t)));
  function identifiesDoor(wall: WallSegment) {
    if (wall.type !== 'door-open' && wall.type !== 'door-closed' && wall.type !== 'door-locked') return false;
    if (map.fogEnabled && (!fog || !doorBesideRevealed(wall, fog, i => fog.revealed[i] === true))) return false;
    if (!map.lightingEnabled) return true;
    const x = (wall.x1 + wall.x2) / 2, y = (wall.y1 + wall.y2) / 2;
    return viewers.some(viewer => {
      const dx = viewer.cx - x, dy = viewer.cy - y;
      const length = Math.hypot(dx, dy) || 1;
      return tierAt({ x: x + 2 * dx / length, y: y + 2 * dy / length }, [viewer], lights, ambient, isPointVisible) !== 'dark';
    });
  }
  return { party, shown, viewers, lights, fog, identifiesDoor, seesPoint, audience: pathAudience(playerId) };
}

/** An unchanged personal terrain address lets the canvas keep its decoded bitmap.
 * Clock expiry can change coverage without changing the map row.
 */
export function terrainVersion(map: MapRow, spirit: boolean, ambient: AmbientLight, scene: ReturnType<typeof sceneVisibility>) {
  return createHash('sha256').update(JSON.stringify([
    map.id, map.width, map.height, map.gridSize, map.lightingEnabled, map.fogEnabled, scene.fog?.revealed,
    spirit && map.spiritLayerUrl || map.baseLayerUrl || map.imageUrl, ambient, scene.viewers, scene.lights,
    ...(map.explorePaths ? [map.explorationEnabled, pathVersions(map.explorationVersions)[pathVersionKey(scene.audience, spirit)]] : []),
  ])).digest('hex');
}

/** Actions refer to the live authority decision even when the pixels are reusable. */
export function sceneCommandRevision(map: MapRow & { illuminationPlan?: { presentationVersion: number } | null },
  userId: string, pictureVersion: string) {
  return createHash('sha256').update(JSON.stringify([
    map.id, map.updatedAt.getTime(), map.illuminationPlan?.presentationVersion, userId, pictureVersion,
  ])).digest('hex');
}

/** Called under the map lock at drop time, including a REST position change. */
export async function matchesSceneCommand(tx: Prisma.TransactionClient, mapId: string, userId: string,
  spirit: boolean, supplied: unknown) {
  if (typeof supplied !== 'string' || supplied.length !== 64) return false;
  const map = await tx.map.findUniqueOrThrow({ where: { id: mapId }, include: { illuminationPlan: approvedLighting } });
  const ambient = playerAmbient(map);
  const scene = sceneVisibility(map, spirit, ambient, await loadLightClocks([map], tx), userId);
  return supplied === sceneCommandRevision(map, userId, terrainVersion(map, spirit, ambient, scene));
}

/** Changed seats start a new interaction revision for the table. The picture
 * key intentionally stays independent, even for a demotion and immediate return. */
export async function invalidatePresentedCommands(tx: Prisma.TransactionClient, campaignId: string) {
  await tx.$executeRaw`UPDATE "Map" AS m
    SET "updatedAt" = GREATEST(m."updatedAt" + INTERVAL '1 millisecond', clock_timestamp() AT TIME ZONE 'UTC')
    FROM "Campaign" AS c WHERE c.id = ${campaignId} AND c."currentMapId" = m.id
      AND m."campaignId" = c.id AND m."protectedArtwork"`;
}
