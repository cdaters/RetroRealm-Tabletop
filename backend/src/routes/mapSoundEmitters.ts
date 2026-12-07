import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { Response } from 'express';
import { Prisma, type Asset } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { maySelect } from '../services/campaignAudioAccess';
import { soundFitsMap } from '../services/positionalSound';
import { audibleEmitters, emitterRunning } from '../services/emitterHearing';
import { soundEmitterDefinition, MAX_MAP_EMITTERS } from '../validators/soundEmitter';
import { streamAudioFile } from '../utils/streamAudioFile';
import { storedFilePath } from '../utils/storedPath';

const edit = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), definition: soundEmitterDefinition, enabled: z.boolean(), revision: z.uuid().nullable() }),
  z.strictObject({ action: z.literal('remove'), sourceKey: z.uuid(), revision: z.uuid() }),
]);

export async function preparedEmitters(req: AuthenticatedRequest, res: Response) {
  const { campaignId, mapId } = req.params;
  const map = await prisma.map.findFirst({ where: { id: mapId, campaignId, campaign: { memberships: {
    some: { userId: req.session.userId!, role: 'GM' },
  } } }, select: { soundEmitters: { orderBy: { name: 'asc' }, include: { asset: {
    select: { type: true, scope: true, campaignId: true, uploadedById: true },
  } } } } });
  if (!map) return res.sendStatus(404);
  const sources = map.soundEmitters.map(({ asset, grant: _grant, mapId: _map, startedAt, ...source }) => ({
    ...source, assetId: maySelect(asset, campaignId, req.session.userId!) ? source.assetId : null,
    running: emitterRunning({ ...source, startedAt }, Date.now()),
  }));
  return res.set('Cache-Control', 'private, no-store').json({ sources });
}

export async function editEmitter(req: AuthenticatedRequest, res: Response) {
  const { campaignId, mapId } = req.params, actor = req.session.userId!;
  const parsed = edit.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Check the source, volume, position and hearing radius.' });
  const command = parsed.data;
  const status = await prisma.$transaction(async tx => {
    const [map] = await tx.$queryRaw<{ width: number; height: number }[]> `SELECT width,height FROM "Map" WHERE id=${mapId} AND "campaignId"=${campaignId} FOR UPDATE`;
    const [seat] = await tx.$queryRaw<{ role: string }[]> `SELECT role FROM "CampaignMembership" WHERE "campaignId"=${campaignId} AND "userId"=${actor} FOR SHARE`;
    if (seat?.role !== 'GM') return 403;
    if (!map) return 404;
    const sourceKey = command.action === 'remove' ? command.sourceKey : command.definition.sourceKey;
    const where = { mapId_sourceKey: { mapId, sourceKey } };
    const old = await tx.mapSoundEmitter.findUnique({ where });
    if ((old?.revision ?? null) !== command.revision) return 409;
    if (command.action === 'remove') {
      await tx.mapSoundEmitter.delete({ where });
      return 204;
    }
    const d = command.definition;
    if (!soundFitsMap(d, map.width, map.height)) return 400;
    // An older editor has no way to display a zone. Require an explicit shape change.
    if (old?.zonePoints && d.zonePoints === undefined) return 409;
    const definition = { ...d, zonePoints: d.zonePoints ?? Prisma.DbNull };
    if (!old && await tx.mapSoundEmitter.count({ where: { mapId } }) >= MAX_MAP_EMITTERS) return 422;
    const [asset] = await tx.$queryRaw<Asset[]> `SELECT * FROM "Asset" WHERE id=${d.assetId} FOR SHARE`;
    if (!asset || !maySelect(asset, campaignId, actor) || !(await stat(storedFilePath(asset.filePath)).catch(() => null))?.isFile()) return 404;
    const continuous = old && emitterRunning(old, Date.now()) && command.enabled && old.assetId === d.assetId && old.loop === d.loop;
    const playback = { enabled: command.enabled, startedAt: command.enabled ? (continuous ? old.startedAt : new Date()) : null,
      grant: continuous ? old.grant : randomUUID(), revision: randomUUID() };
    await tx.mapSoundEmitter.upsert({ where, create: { ...definition, ...playback, mapId }, update: { ...definition, ...playback } });
    return 204;
  });
  if (status === 204) return res.sendStatus(204);
  const reasons = { 400: 'Place the source or its corners inside this map.', 403: 'Only the current GM can prepare a sound.',
    404: 'The map or sound file is unavailable.', 409: 'This source changed. Reopen it to edit the current version.',
    422: 'Each map holds up to four sound sources.' };
  return res.status(status).json({ message: reasons[status] });
}

export async function hearMap(req: AuthenticatedRequest, res: Response) {
  const heard = await audibleEmitters(req.params.campaignId, req.session.userId!);
  const files = await Promise.all(heard.map(row => stat(storedFilePath(row.asset.filePath)).catch(() => null)));
  return res.set('Cache-Control', 'private, no-store').json({
    voices: heard.filter((_, i) => files[i]?.isFile()).map(row => row.voice), serverTime: Date.now(),
  });
}

export async function hearMedia(req: AuthenticatedRequest, res: Response) {
  res.set('Cache-Control', 'private, no-store');
  if (!z.uuid().safeParse(req.params.grant).success) return res.sendStatus(404);
  const [heard] = await audibleEmitters(req.params.campaignId, req.session.userId!, req.params.grant);
  return heard ? streamAudioFile(req, res, heard.asset) : res.sendStatus(404);
}
