import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { approvedLighting, playerAmbient, sceneVisibility } from './sceneVisibility';
import { loadLightClocks } from './lightClocks';
import { readTokens, toJson } from '../utils/prisma-json';
import { seesCurrentPlane } from '../utils/spirit-layer';
import { tabletopMask } from '../utils/tabletopMask';
import { regionalAmbient } from '../validators/illuminationPlan';
import { packTerrain, pathAudience, pathBoundary, pathPicture, pathVersionKey, pathVersions, terrainAsset, terrainRaster, unpackTerrain } from './pathTerrain';
import { canTravelPath } from '../utils/movement';

type Point = { x: number; y: number };

/** Samples lie on actual waypoint legs. Long moves may remember less ground;
 * interpolation across a bend or painting the space between samples could reveal it. */
export function pathSamples(points: Point[], limit: number): Point[] {
  if (points.length < 2) return points;
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  const distance = lengths.reduce((a, b) => a + b, 0);
  if (!distance) return [];
  const intervals = Math.max(1, Math.min(limit - 1, Math.ceil(distance * 2)));
  const samples = [points[0]];
  let leg = 0, traversed = 0;
  for (let i = 1; i < intervals; i++) {
    const step = distance * i / intervals;
    while (leg < lengths.length - 1 && traversed + lengths[leg] <= step) traversed += lengths[leg++];
    const a = points[leg], b = points[leg + 1], t = (step - traversed) / lengths[leg];
    samples.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  samples.push(points[points.length - 1]);
  return samples;
}

// Called only inside the locked movement transaction, before replacing the stored origin.
// An undefined GM route is a reposition. Moving through a barrier with collision disabled
// is also a reposition for exploration, even though the existing move can still succeed.
export async function recordAcceptedPath(tx: Prisma.TransactionClient, mapId: string, tokenId: string, end: Point,
  waypoints: unknown, gm: boolean, actorId: string) {
  const map = await tx.map.findUniqueOrThrow({ where: { id: mapId }, include: { illuminationPlan: approvedLighting,
    campaign: { select: { currentMapId: true, spiritLayerEnabled: true } } } });
  const actors = await tx.$queryRaw<{ role: string }[]>`
    SELECT m.role FROM "CampaignMembership" m JOIN "Campaign" c ON m."campaignId"=c.id
    WHERE m."userId"=${actorId} AND c.id=${map.campaignId} FOR SHARE OF m,c`;
  if (actors[0]?.role !== (gm ? 'GM' : 'PLAYER')) return false;
  if (!map.explorePaths || !map.explorationEnabled || !map.protectedArtwork || !map.lightingEnabled || map.campaign.currentMapId !== mapId) return true;
  const tokens = readTokens(map.tokens), token = tokens.find(t => t.id === tokenId);
  if (!token || !token.visible || token.visionEnabled === false || (token.position.x === end.x && token.position.y === end.y && !Array.isArray(waypoints))) return true;
  const spirit = token.layer === 'spirit';
  if (!spirit && token.layer !== 'token') return true;
  const controller = token.controlledBy && await tx.campaignMembership.findFirst({
    where: { campaignId: map.campaignId, userId: token.controlledBy, role: 'PLAYER' }, select: { id: true, userId: true },
  });
  const audiences: { user?: string; membershipId: string | null }[] = [];
  if (controller && seesCurrentPlane('PLAYER', map.campaign.spiritLayerEnabled, tokens, controller.userId) === spirit)
    audiences.push({ user: controller.userId, membershipId: controller.id });
  if (map.campaign.spiritLayerEnabled === spirit && !token.obscured && (token.type === 'player' || (!token.type && token.characterId)))
    audiences.push({ membershipId: null });
  if (!audiences.length) return true;

  const raster = terrainRaster(map), count = raster.width * raster.height;
  const walked = (!gm || Array.isArray(waypoints)) && canTravelPath(map, token, end, waypoints);
  const points = walked ? pathSamples([token.position, ...(Array.isArray(waypoints) ? waypoints as Point[] : []), end],
    Math.max(2, Math.min(96, Math.floor(36_000_000 / count)))) : [end];
  if (!points.length) return true;
  const asset = await terrainAsset(map, spirit, tx), clocks = await loadLightClocks([map], tx);
  const picture = asset && await pathPicture(asset.filePath);
  const versions = pathVersions(map.explorationVersions);
  let changed = false;
  const now = Date.now();
  for (const { user, membershipId } of audiences) {
    const audience = pathAudience(user), where = { mapId_audience_spirit: { mapId, audience, spirit } };
    const ambient = !user && map.illuminationPlan?.appliedRevision != null
      ? regionalAmbient(map, map.illuminationPlan.appliedRegions) : playerAmbient(map);
    const previous = await tx.pathExploration.findUnique({ where });
    let bits: Uint8Array | undefined, boundary = '', extended = false;
    for (const position of points) {
      const staged = { ...map, tokens: toJson(tokens.map(t => t.id === tokenId ? { ...t, position } : t)) as Prisma.JsonValue };
      const scene = sceneVisibility(staged, spirit, ambient, clocks, user, undefined, now);
      if (!bits) {
        boundary = pathBoundary(map, spirit, picture?.digest, scene.fog);
        bits = previous?.boundary === boundary && previous.membershipId === membershipId
          ? unpackTerrain(previous.pixels, raster.width, raster.height) : new Uint8Array(Math.ceil(count / 8));
      }
      const mask = tabletopMask(raster, scene.viewers, scene.lights, ambient, true, map.fogEnabled, scene.fog);
      for (let i = 0; i < count; i++) {
        if (!mask[i]) continue;
        const byte = i >> 3, flag = 1 << (i & 7);
        if (!(bits[byte] & flag)) { bits[byte] |= flag; extended = true; }
      }
    }
    if (!extended || !bits) continue;
    const data = { boundary, membershipId, pixels: packTerrain(bits) };
    await tx.pathExploration.upsert({ where, create: { mapId, audience, spirit, ...data }, update: data });
    versions[pathVersionKey(audience, spirit)] = randomUUID();
    changed = true;
  }
  if (changed) await tx.map.update({ where: { id: mapId }, data: { explorationVersions: versions } });
  return true;
}
