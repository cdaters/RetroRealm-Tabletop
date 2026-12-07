import { sceneVisibility, terrainVersion } from './sceneVisibility';
import { sideOf } from '../websocket/groupInitiative';
import type { Map as MapRow } from '@prisma/client';
import { openPicture, encodeRgbaPng } from '../utils/sharpInput';
import { createHash } from 'node:crypto';
import { prisma } from '../config/database';
import type { FogState, LightClockSnapshot } from '../types/walls';
import { pathAudience, pathBoundary, pathPicture, pathVersionKey, pathVersions, terrainAsset, terrainRaster, unpackTerrain } from './pathTerrain';
import { managedLights } from '../utils/mapLights';
import { storedFilePath } from '../utils/storedPath';
import type { Viewer, Lit, AmbientLight } from '../utils/visibilityRule';
import { tabletopMask } from '../utils/tabletopMask';
import { getState } from '../websocket/initiativeState';
import { loadLightClocks } from './lightClocks';

// Only a finished, redacted bitmap leaves the server. In particular a display
// cannot remove a browser overlay to recover the underlying map or secret walls.
const pictures = new Map<string, string>();
export async function sceneTerrain(
  map: MapRow,
  spirit: boolean,
  viewers: Viewer[],
  lights: Lit[],
  fog: FogState | null,
  ambient: AmbientLight,
  previous?: string,
  audience?: string,
) {
  const asset = await terrainAsset(map, spirit);
  const { width, height, mapWidth: fullWidth, mapHeight: fullHeight } = terrainRaster(map);
  const picture = map.explorePaths && asset ? await pathPicture(asset.filePath) : null;
  const version = audience && map.explorePaths && map.explorationEnabled
    ? pathVersions(map.explorationVersions)[pathVersionKey(audience, spirit)] : undefined;
  const identity = version && audience ? { mapId_audience_spirit: { mapId: map.id, audience, spirit } } : undefined;
  const saved = identity ? await prisma.pathExploration.findUnique({ where: identity, select: { boundary: true, membershipId: true } }) : null;
  const fogRevision = createHash('sha256')
    .update(JSON.stringify([map.fogEnabled, fog?.revealed]))
    .digest('hex');
  const memory = !map.explorePaths && map.explorationEnabled
    ? createHash('sha256')
        .update(
          JSON.stringify([
            map.id,
            spirit,
            map.baseLayerUrl || map.imageUrl,
            map.spiritLayerUrl,
            asset,
            width,
            height,
            fogRevision,
          ]),
        )
        .digest('hex')
    : null;
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        map.id,
        asset,
        fullWidth,
        fullHeight,
        map.baseLayerUrl || map.imageUrl,
        map.spiritLayerUrl,
        viewers,
        lights,
        map.lightingEnabled,
        ambient,
        fogRevision,
        memory,
        ...(map.explorePaths ? [version, audience, saved, picture?.digest] : []),
      ]),
    )
    .digest('hex');
  if (previous === key) return { key, memory };
  let data = pictures.get(key);
  if (!data) {
    const mask = tabletopMask(
      { width, height, mapWidth: fullWidth, mapHeight: fullHeight },
      viewers,
      lights,
      ambient,
      map.lightingEnabled,
      map.fogEnabled,
      fog,
    );
    const matching = identity && saved?.boundary === pathBoundary(map, spirit, picture?.digest, fog)
      ? await prisma.pathExploration.findUnique({ where: identity, select: { pixels: true, boundary: true } }) : null;
    const remembered = matching && matching.boundary === saved?.boundary
      ? unpackTerrain(matching.pixels, width, height) : undefined;
    const pixels = asset
      ? await (await openPicture(picture?.data ?? storedFilePath(asset.filePath))).resize(width, height, { fit: 'fill' })
          .toColourspace('srgb').ensureAlpha().raw().toBuffer()
      : Buffer.alloc(width * height * 4, Buffer.from([87, 82, 74, 255]));
    for (let i = 0; i < mask.length; i++) {
      const offset = 4 * i;
      if (!mask[i] && remembered && (remembered[i >> 3] & (1 << (i & 7)))) {
        const grey = Math.round((pixels[offset] * 0.3 + pixels[offset + 1] * 0.59 + pixels[offset + 2] * 0.11) * 0.30);
        pixels.fill(grey, offset, offset + 3);
      } else if (!mask[i]) pixels.fill(0, offset, offset + 4);
      else if (mask[i] === 1) for (let c = 0; c < 3; c++) pixels[offset + c] >>= 1;
    }
    data = (await encodeRgbaPng(pixels,width,height)).toString('base64');
    if (pictures.size >= 8) pictures.delete(pictures.keys().next().value!);
    pictures.set(key, data);
  }
  return { key, data, memory };
}

export async function tabletopView(map: MapRow, spirit: boolean, previous?: string, ambient: AmbientLight = map.globalIllumination, playerId?: string, sampledClocks?: ReadonlyMap<string, LightClockSnapshot>) {
  const clocks = sampledClocks ?? await loadLightClocks([map]);
  const visibility = sceneVisibility(map, spirit, ambient, clocks, playerId);
  const { party, shown, viewers, lights, fog } = visibility;
  const allowed = new Set(shown.map((t) => t.id));
  const partyIds = new Set(party.map((t) => t.id));
  const timers = managedLights(map.lights).flatMap((l) => {
    const held = l.management.tokenId,
      clockId = l.management.fuel?.clockId;
    const clock = clockId && clocks.get(clockId);
    if (!held || !partyIds.has(held) || !allowed.has(held) || !clock) return [];
    return [
      {
        id: l.id,
        name: l.management.inventoryItem ? l.management.name : 'Carried light',
        deadline: clock.deadline,
        remainingMs: clock.remainingMs,
        remainingRounds: clock.remainingRounds,
      },
    ];
  });
  const combat = getState(map.campaignId);
  return {
    id: map.id,
    name: map.name,
    width: map.width,
    height: map.height,
    ...(playerId && map.protectedArtwork && { terrainVersion: terrainVersion(map, spirit, ambient, visibility) }),
    terrain: await sceneTerrain(map, spirit, viewers, lights, fog, ambient, previous, party.length ? pathAudience(playerId) : undefined),
    tokens: shown.map((t) => ({
      id: t.id,
      name: t.name,
      position: t.position,
      size: t.size,
      party: partyIds.has(t.id),
      hp: t.hp?.current,
      conditions: t.conditions ?? [],
    })),
    timers,
    ...(combat.group && combat.combatants.some(c => c.mapId === map.id && allowed.has(c.tokenId) && sideOf(c) === combat.group?.turn)
      ? { groupTurn: combat.group.turn, combatRound: combat.round } : {}),
    initiative: combat.active
      ? combat.combatants
          .filter((c) => c.mapId === map.id && allowed.has(c.tokenId))
          .map((c) => ({ id: c.tokenId, active: combat.currentTokenId === c.tokenId }))
      : [],
  };
}
