import type { Map as MapRow } from '@prisma/client';
import { openPicture, encodeRgbaPng } from '../utils/sharpInput';
import { createHash } from 'node:crypto';
import { prisma } from '../config/database';
import type { FogState, WallSegment } from '../types/walls';
import { extractAssetId } from '../utils/asset-urls';
import { lightsForMap, managedLights } from '../utils/mapLights';
import { readTokens } from '../utils/prisma-json';
import { computeVisibility, isPointVisible } from '../utils/raycasting';
import { storedFilePath } from '../utils/storedPath';
import { tokenCentre } from '../utils/tokenCentre';
import { tokenSentTo } from '../utils/tokenMask';
import { tierAt, type Viewer, type Lit } from '../utils/visibilityRule';
import { tabletopMask } from '../utils/tabletopMask';
import { getState } from '../websocket/initiativeState';
import { loadFogState, fogFits } from '../websocket/shared';
import { loadLightClocks } from './lightClocks';

// Only a finished, redacted bitmap leaves the server. In particular a display
// cannot remove a browser overlay to recover the underlying map or secret walls.
const pictures = new Map<string, string>();
async function terrain(
  map: MapRow,
  spirit: boolean,
  viewers: Viewer[],
  lights: Lit[],
  fog: FogState | null,
  previous?: string,
) {
  const id = extractAssetId(spirit && map.spiritLayerUrl ? map.spiritLayerUrl : map.baseLayerUrl);
  const asset = id
    ? await prisma.asset.findFirst({
        where: {
          id,
          type: 'MAP',
          OR: [{ scope: 'GLOBAL' }, { scope: 'CAMPAIGN', campaignId: map.campaignId }],
        },
        select: { filePath: true },
      })
    : null;
  const fullWidth = map.width * map.gridSize,
    fullHeight = map.height * map.gridSize;
  const scale = Math.min(1, 1600 / Math.max(fullWidth, fullHeight));
  const width = Math.max(1, Math.round(fullWidth * scale)),
    height = Math.max(1, Math.round(fullHeight * scale));
  const fogRevision = createHash('sha256')
    .update(JSON.stringify([map.fogEnabled, fog?.revealed]))
    .digest('hex');
  const memory = map.explorationEnabled
    ? createHash('sha256')
        .update(
          JSON.stringify([
            map.id,
            spirit,
            map.baseLayerUrl,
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
        map.baseLayerUrl,
        map.spiritLayerUrl,
        viewers,
        lights,
        map.lightingEnabled,
        map.globalIllumination,
        fogRevision,
        memory,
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
      map.globalIllumination,
      map.lightingEnabled,
      map.fogEnabled,
      fog,
    );
    const pixels = asset
      ? await (await openPicture(storedFilePath(asset.filePath))).resize(width, height, { fit: 'fill' })
          .toColourspace('srgb').ensureAlpha().raw().toBuffer()
      : Buffer.alloc(width * height * 4, Buffer.from([87, 82, 74, 255]));
    for (let i = 0; i < mask.length; i++) {
      const offset = 4 * i;
      if (!mask[i]) pixels.fill(0, offset, offset + 4);
      else if (mask[i] === 1) for (let c = 0; c < 3; c++) pixels[offset + c] >>= 1;
    }
    data = (await encodeRgbaPng(pixels,width,height)).toString('base64');
    if (pictures.size >= 8) pictures.delete(pictures.keys().next().value!);
    pictures.set(key, data);
  }
  return { key, data, memory };
}

export async function tabletopView(map: MapRow, spirit: boolean, previous?: string) {
  const width = map.width * map.gridSize,
    height = map.height * map.gridSize;
  const tokens = readTokens(map.tokens).filter((t) => t.visible && t.layer === (spirit ? 'spirit' : 'token'));
  const party = tokens.filter((t) => (t.type === 'player' || (!t.type && t.characterId)) && !t.obscured);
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
  const clocks = await loadLightClocks([map]);
  const lights: Lit[] = map.lightingEnabled
    ? lightsForMap(map, clocks, false, spirit, Date.now())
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
  const shown = tokens
    .filter((t) => {
      const pt = tokenCentre(t, map.gridSize, map.height);
      return (
        revealed(pt.x, pt.y) &&
        (!map.lightingEnabled ||
          tierAt(pt, viewers, lights, map.globalIllumination, isPointVisible) !== 'dark')
      );
    })
    .map((t) => tokenSentTo(t, false));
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
      },
    ];
  });
  const combat = getState(map.campaignId);
  return {
    id: map.id,
    name: map.name,
    width: map.width,
    height: map.height,
    terrain: await terrain(map, spirit, viewers, lights, fog, previous),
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
    initiative: combat.active
      ? combat.combatants
          .filter((c) => c.mapId === map.id && allowed.has(c.tokenId))
          .map((c) => ({ id: c.tokenId, active: combat.currentTokenId === c.tokenId }))
      : [],
  };
}
