import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { extractAssetId } from '../utils/asset-urls';

type Scene = {
  id: string;
  campaignId: string;
  imageUrl: string;
  baseLayerUrl: string;
  spiritLayerUrl?: string | null;
  protectedArtwork: boolean;
  updatedAt: Date;
};

/** Use the map identity, never the source identity, for a protected player's picture. */
export function artworkForSeat<T extends Scene>(row: T, role: string, version?: string, shared?: ReadonlySet<string>) {
  const { protectedArtwork, ...map } = row;
  if (role === 'GM') return map;
  if (!protectedArtwork) {
    if (!shared?.size) return map;
    for (const layer of artworkLayers) {
      const source = map[layer];
      const id = extractAssetId(source);
      if (source && id && shared.has(id.toLowerCase())) Object.assign(map, { [layer]: scenePictureAddress(row, layer, source) });
    }
    return map;
  }
  const address = `/api/campaigns/${map.campaignId}/maps/${map.id}/terrain?v=${version ?? row.updatedAt.getTime()}`;
  return { ...map, imageUrl: address, baseLayerUrl: address, ...('spiritLayerUrl' in map && { spiritLayerUrl: null }) };
}

export const artworkLayers = ['imageUrl', 'baseLayerUrl', 'spiritLayerUrl'] as const;
export type ArtworkLayer = typeof artworkLayers[number];

export const scenePictureVersion = (source: string) => createHash('sha256').update(source).digest('hex');

export function scenePictureAddress(map: Pick<Scene, 'id' | 'campaignId'>, layer: ArtworkLayer, source: string) {
  return `/api/campaigns/${map.campaignId}/maps/${map.id}/artwork/${layer}?v=${scenePictureVersion(source)}`;
}

type SourceMap = Pick<Scene, 'imageUrl' | 'baseLayerUrl' | 'spiritLayerUrl' | 'protectedArtwork'>;

/** One lookup per projection, including a broadcast to several seats. */
export async function sharedPicturesForSeats(maps: readonly SourceMap[], users: string[]) {
  const result = new Map<string, Set<string>>();
  const ids = pictureIds(maps.filter(map => !map.protectedArtwork));
  if (!users.length || !ids.size) return result;
  const members = { userId: { in: users }, role: { not: 'GM' as const } };
  const sources = await prisma.map.findMany({
    where: {
      protectedArtwork: true, campaign: { memberships: { some: members } },
      OR: [...ids].flatMap(id => artworkLayers.map(layer => ({ [layer]: { contains: id, mode: 'insensitive' } }))),
    },
    select: { ...protectedSourceFields, campaign: { select: { memberships: { where: members, select: { userId: true } } } } },
  });
  for (const source of sources) {
    const matched = [...pictureIds([source])].filter(id => ids.has(id));
    for (const { userId } of source.campaign.memberships) {
      const found = result.get(userId) ?? new Set<string>();
      matched.forEach(id => found.add(id));
      result.set(userId, found);
    }
  }
  return result;
}

export const protectedSourceFields = { imageUrl: true, baseLayerUrl: true, spiritLayerUrl: true } as const;

/** A seat's protected sources remain private across map switches and other asset grants. */
export async function protectedSourcesFor(userId: string, assetId?: string): Promise<Set<string>> {
  const where: Prisma.MapWhereInput = {
    protectedArtwork: true, campaign: { memberships: { some: { userId, role: { not: 'GM' } } } },
  };
  if (assetId) {
    where.OR = [
      { imageUrl: { contains: assetId, mode: 'insensitive' } },
      { baseLayerUrl: { contains: assetId, mode: 'insensitive' } },
      { spiritLayerUrl: { contains: assetId, mode: 'insensitive' } },
    ];
  }
  return pictureIds(await prisma.map.findMany({ where, select: protectedSourceFields }));
}

export function pictureIds(maps: readonly Pick<Scene, 'imageUrl' | 'baseLayerUrl' | 'spiritLayerUrl'>[]) {
  const sources = new Set<string>();
  for (const map of maps) {
    for (const layer of artworkLayers) {
      const id = extractAssetId(map[layer]);
      if (id) sources.add(id.toLowerCase());
    }
  }
  return sources;
}
