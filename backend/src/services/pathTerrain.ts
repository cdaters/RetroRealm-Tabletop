import { open } from 'node:fs/promises';
import { storedFilePath } from '../utils/storedPath';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { Map as MapRow, Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { extractAssetId } from '../utils/asset-urls';
import type { FogState } from '../types/walls';

export function terrainRaster(map: Pick<MapRow, 'width' | 'height' | 'gridSize'>) {
  const mapWidth = map.width * map.gridSize, mapHeight = map.height * map.gridSize;
  const scale = Math.min(1, 1600 / Math.max(mapWidth, mapHeight));
  return { mapWidth, mapHeight, width: Math.max(1, Math.round(mapWidth * scale)), height: Math.max(1, Math.round(mapHeight * scale)) };
}

export function terrainAsset(map: MapRow, spirit: boolean, db: Pick<Prisma.TransactionClient, 'asset'> = prisma) {
  const id = extractAssetId(spirit && map.spiritLayerUrl ? map.spiritLayerUrl : map.baseLayerUrl || map.imageUrl);
  return id ? db.asset.findFirst({
    where: { id, type: 'MAP', OR: [{ scope: 'GLOBAL' }, { scope: 'CAMPAIGN', campaignId: map.campaignId },
      { scope: 'USER', uploadedBy: { campaignMemberships: { some: { campaignId: map.campaignId } } } }] },
    select: { filePath: true },
  }) : null;
}

// A GM can paint over an asset without changing its address. Hash the exact bytes that
// will be rendered. An open file remains a consistent snapshot across an atomic replacement.
// The stat signature is only a local cache hint; the durable boundary uses the content hash.
type Picture = { data: Buffer; digest: string };
const recentPictures = new Map<string, Picture>();
const pictureBudget = 32 * 1024 * 1024;
let cachedBytes = 0;
export async function pathPicture(filePath: string): Promise<Picture> {
  const file = await open(storedFilePath(filePath), 'r');
  try {
    const stat = await file.stat({ bigint: true });
    const key = [filePath, stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
    const cached = recentPictures.get(key);
    if (cached) return cached;
    const data = await file.readFile();
    const picture = { data, digest: createHash('sha256').update(data).digest('hex') };
    if (data.length <= pictureBudget && !recentPictures.has(key)) {
      while (cachedBytes + data.length > pictureBudget) {
        const first = recentPictures.entries().next().value!;
        cachedBytes -= first[1].data.length;
        recentPictures.delete(first[0]);
      }
      recentPictures.set(key, picture);
      cachedBytes += data.length;
    }
    return picture;
  } finally {
    await file.close();
  }
}

export function pathBoundary(map: MapRow, spirit: boolean, file: string | undefined, fog: FogState | null) {
  return createHash('sha256').update(JSON.stringify([map.campaignId, map.id, spirit, map.width, map.height,
    map.gridSize, map.imageUrl, map.baseLayerUrl, map.spiritLayerUrl, file, map.fogEnabled, fog?.revealed])).digest('hex');
}

export const pathAudience = (user?: string) => user ? 'player:' + user : 'party';
export const pathVersionKey = (audience: string, spirit: boolean) => (spirit ? 'spirit/' : 'material/') + audience;

export function pathVersions(value: Prisma.JsonValue): Record<string, string> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {};
}

export function unpackTerrain(bytes: Uint8Array, width: number, height: number) {
  const expected = Math.ceil(width * height / 8);
  const bits = inflateRawSync(bytes, { maxOutputLength: expected });
  if (bits.length !== expected) throw new Error('Invalid explored terrain dimensions');
  return bits;
}

export function packTerrain(bits: Uint8Array) {
  return new Uint8Array(deflateRawSync(bits, { level: 1 }));
}
