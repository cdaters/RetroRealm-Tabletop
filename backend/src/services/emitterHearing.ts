import { Prisma, type MapSoundEmitter } from '@prisma/client';
import { prisma } from '../config/database';
import { readTokens } from '../utils/prisma-json';
import { seesCurrentPlane } from '../utils/spirit-layer';
import { availableAudio } from './campaignAudioAccess';
import { mapPolygon } from '../validators/mapPolygon';
import { positionalGain } from './positionalSound';

export function emitterRunning(source: Pick<MapSoundEmitter, 'startedAt' | 'loop' | 'windowSeconds'>, now: number) {
  return !!source.startedAt && (source.loop || now < source.startedAt.getTime() + source.windowSeconds * 1000);
}

/** The snapshot and every byte-range request resolve the same committed listener perspective. */
export function audibleEmitters(campaignId: string, userId: string, grant?: string) {
  return prisma.$transaction(async tx => {
    const seat = await tx.campaignMembership.findUnique({
      where: { userId_campaignId: { campaignId, userId } },
      select: { role: true, campaign: { select: { currentMapId: true, spiritLayerEnabled: true } } },
    });
    if (!seat?.campaign.currentMapId || seat.role === 'SPECTATOR') return [];
    return hearingAtMap(tx, campaignId, seat.campaign.currentMapId, seat.campaign.spiritLayerEnabled,
      seat.role === 'PLAYER' ? userId : undefined, grant);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

/** Without a player seat, positionalGain uses the visible public party tokens. */
export async function hearingAtMap(tx: Prisma.TransactionClient, campaignId: string, mapId: string,
  spiritEnabled: boolean, playerId?: string, grant?: string) {
  const sources = await tx.mapSoundEmitter.findMany({
    where: { mapId: mapId, enabled: true, startedAt: { not: null }, grant, asset: availableAudio(campaignId) },
    include: { asset: { select: { id: true, filePath: true } } }, orderBy: { sourceKey: 'asc' },
  });
  if (!sources.length) return [];
  const map = await tx.map.findFirst({ where: { id: mapId, campaignId },
    select: { width: true, height: true, gridSize: true, feetPerSquare: true, tokens: true, wallSegments: true } });
  if (!map) return [];
  const spirit = playerId ? seesCurrentPlane('PLAYER', spiritEnabled, readTokens(map.tokens), playerId) : spiritEnabled;
  const now = Date.now();
  return sources.flatMap(source => {
    if (!source.startedAt || !emitterRunning(source, now)) return [];
    const zone = mapPolygon.nullable().safeParse(source.zonePoints);
    if (!zone.success) return [];
    const volume = source.volume * positionalGain(map, { ...source, zonePoints: zone.data }, spirit, playerId);
    if (volume <= 0) return [];
    return [{ asset: source.asset, grant: source.grant, voice: {
      mediaUrl: '/api/campaigns/' + campaignId + '/hearing/media/' + source.grant,
      startedAt: source.startedAt.getTime(), positionMs: 0, loop: source.loop, volume, fadeMs: 250,
      endsAt: source.loop ? null : source.startedAt.getTime() + source.windowSeconds * 1000,
    } }];
  });
}
