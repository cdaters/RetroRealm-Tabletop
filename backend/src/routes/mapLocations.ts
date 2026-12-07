import { createHash, randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { canReadAsset } from '../services/permissions';
import { bestEffort, emitToMapReaders, getSocketInstance } from '../websocket/utils';
import { withMapsLocked } from '../utils/mapTokens';
import { toJson } from '../utils/prisma-json';

import { discoveryPicture, visibleDiscoveries, reviewRoomPicture, DisclosureError } from '../services/roomDisclosures';
import { discovery, discoveryAudience, imageDigest, keyedRoom as room } from '../validators/mapLocations';

const uuid = z.string().uuid();
const revision = z.number().int().min(0).max(2147483646);
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), id: uuid, revision: revision.nullable(), room }).strict(),
  z.strictObject({ action: z.literal('review-share'), id: uuid, revision, picture: z.boolean() }),
  z.strictObject({ action: z.literal('share'), id: uuid, revision, discovery, review: z.strictObject({
    audience: discoveryAudience, picture: imageDigest.nullable(), display: imageDigest.nullable(),
  }).optional() }),
  z.object({ action: z.literal('retract'), id: uuid, revision }).strict(),
  z.object({ action: z.literal('delete'), id: uuid, revision }).strict(),
]);

const privateFields = {
  id: true, encounterGroupId: true, number: true, title: true, x: true, y: true, revision: true, details: true, recoveredDiscovery: true, published: true,
} as const;

class LocationError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export async function listKeyedLocations(req: AuthenticatedRequest, res: Response) {
  const { campaignId, id } = req.params;
  const map = await prisma.map.findFirst({
    where: { id, campaignId, campaign: { memberships: { some: { userId: req.session.userId!, role: 'GM' } } } },
    select: { locations: { select: privateFields, orderBy: { number: 'asc' } } },
  });
  if (!map) { res.status(404).json({ message: 'Map unavailable.' }); return; }
  res.set('Cache-Control', 'private, no-store').json(map);
}

export async function listLocationDiscoveries(req: AuthenticatedRequest, res: Response) {
  const { campaignId, id } = req.params;
  res.set('Cache-Control', 'private, no-store');
  const viewer = { userId: req.session.userId! };
  if (req.query.picture !== undefined) {
    const grant = uuid.safeParse(req.query.picture);
    const bytes = grant.success && await discoveryPicture(campaignId, id, viewer, grant.data);
    if (!bytes) { res.sendStatus(404); return; }
    res.type('image/webp').send(bytes);
    return;
  }
  const discoveries = await visibleDiscoveries(campaignId, id, viewer);
  if (!discoveries) { res.status(404).json({ message: 'Map unavailable.' }); return; }
  res.json({ discoveries });
}

export async function writeKeyedLocation(req: AuthenticatedRequest, res: Response) {
  const input = action.safeParse(req.body);
  if (!input.success) { res.status(400).json({ message: 'Check the location details and try again.' }); return; }
  const command = input.data;
  const { campaignId, id: mapId } = req.params;
  const userId = req.session.userId!;

  try {
    if (command.action === 'save') {
      for (const [id, type] of [[command.room.details.document?.id, 'DOCUMENT'], [command.room.details.artworkId, 'MAP']] as const) {
        if (!id) continue;
        const asset = await prisma.asset.findUnique({
          where: { id },
          select: { id: true, type: true, uploadedById: true, scope: true, campaignId: true },
        });
        const correctType = asset?.type === type || (type === 'MAP' && asset?.type === 'TOKEN');
        if (!asset || !correctType || !await canReadAsset(asset, userId, req.session.platformRole === 'ADMIN')) {
          throw new LocationError('Choose a document or image you can open.', 400);
        }
      }
    }
    if (command.action === 'review-share') {
      const row = await prisma.mapLocation.findFirst({
        where: { id: command.id, revision: command.revision, mapId, map: { campaignId, activeCampaigns: {
          some: { id: campaignId, memberships: { some: { userId, role: 'GM' } } },
        } } }, select: { details: true },
      });
      if (!row) throw new DisclosureError('Switch to this map and reopen the current location to review sharing.');
      const members = await prisma.campaignMembership.findMany({ where: { campaignId, role: { in: ['PLAYER','SPECTATOR'] } },
        select: { id: true, role: true, user: { select: { displayName: true } } }, orderBy: { id: 'asc' } });
      const display = await prisma.tabletopDisplay.findUnique({ where: { campaignId }, select: { keyHash: true } });
      const picture = command.picture ? await reviewRoomPicture(prisma, row.details, userId) : null;
      res.set('Cache-Control', 'private, no-store').json({ members, display: display && createHash('sha256').update(display.keyHash).digest('hex'),
        picture: picture && { digest: picture.digest, preview: 'data:image/webp;base64,' + picture.bytes.toString('base64') } });
      return;
    }
    let publicChanged = false;
    const location = await withMapsLocked([mapId], async tx => {
      const map = await tx.map.findFirst({
        where: { id: mapId, campaignId, campaign: { memberships: { some: { userId, role: 'GM' } } } },
        select: { width: true, height: true, gridSize: true },
      });
      if (!map) throw new LocationError('Map unavailable.', 404);
      const row = await tx.mapLocation.findFirst({ where: { mapId, id: command.id } });
      if ((row?.revision ?? null) !== command.revision) throw new LocationError('This location has changed. Reload it before saving.');
      if (command.action === 'save') {
        const { details, ...fields } = command.room;
        if (fields.x >= map.width * map.gridSize || fields.y >= map.height * map.gridSize) {
          throw new LocationError('Place the marker inside the map.', 400);
        }
        if (details.relatedIds.includes(command.id) || new Set(details.relatedIds).size !== details.relatedIds.length ||
            await tx.mapLocation.count({ where: { mapId, id: { in: details.relatedIds } } }) !== details.relatedIds.length) {
          throw new LocationError('Choose distinct related locations from this map.', 400);
        }
        if (fields.encounterGroupId && !await tx.encounterGroup.findFirst({
          where: { id: fields.encounterGroupId, campaignId }, select: { id: true },
        })) throw new LocationError('Choose an encounter prepared for this campaign.', 400);
        const taken = await tx.mapLocation.findFirst({ where: { mapId, number: fields.number, NOT: { id: command.id } }, select: { id: true } });
        if (taken) throw new LocationError('This map already has that location number.');
        const data = { ...fields, details: toJson(details) };
        if (row) {
          return tx.mapLocation.update({ where: { id: row.id }, data: { ...data, revision: { increment: 1 } }, select: privateFields });
        }
        if (await tx.mapLocation.count({ where: { mapId } }) >= 200) throw new LocationError('This map already has 200 locations.');
        if (await tx.mapLocation.findUnique({ where: { id: command.id }, select: { id: true } })) {
          throw new LocationError('Choose a new location identifier.');
        }
        return tx.mapLocation.create({ data: { ...data, id: command.id, mapId }, select: privateFields });
      }
      if (!row) throw new LocationError('Location unavailable.', 404);
      publicChanged = command.action === 'share' || row.published !== null;
      if (command.action === 'delete') {
        await tx.mapLocation.delete({ where: { id: row.id } });
        const neighbors = await tx.mapLocation.findMany({
          where: { mapId, details: { path: ['relatedIds'], array_contains: [row.id] } },
          select: { id: true, details: true },
        });
        for (const neighbor of neighbors) {
          const details = room.shape.details.parse(neighbor.details);
          await tx.mapLocation.update({ where: { id: neighbor.id }, data: {
            details: toJson({ ...details, relatedIds: details.relatedIds.filter(id => id !== row.id) }),
            revision: { increment: 1 },
          } });
        }
        return null;
      }
      let published: Prisma.InputJsonValue | typeof Prisma.DbNull = Prisma.DbNull;
      if (command.action === 'share') {
        published = toJson(command.discovery);
        if (command.review) {
          const { audience, picture: digest, display: requestedDisplay } = command.review;
          if (!await tx.campaign.count({ where: { id: campaignId, currentMapId: mapId } }))
            throw new DisclosureError('Switch to this map before sharing.');
          if (Array.isArray(audience) && ((!audience.length && !requestedDisplay) || await tx.campaignMembership.count({
            where: { campaignId, id: { in: audience }, role: { in: ['PLAYER', 'SPECTATOR'] } },
          }) !== audience.length)) throw new DisclosureError('Review the current recipients before sharing.');
          const display = requestedDisplay && await tx.tabletopDisplay.findUnique({ where: { campaignId }, select: { keyHash: true } });
          if (requestedDisplay && (!display || createHash('sha256').update(display.keyHash).digest('hex') !== requestedDisplay))
            throw new DisclosureError('The display pairing changed. Review the audience again.');
          const picture = digest ? await reviewRoomPicture(tx, row.details, userId) : null;
          if (digest && digest !== picture?.digest) throw new DisclosureError('The picture changed. Review the new image before sharing.');
          published = toJson({ ...command.discovery, audience, display: display ? display.keyHash : null, grant: randomUUID(),
            artwork: picture ? { assetId: picture.assetId, digest, gmId: userId } : null });
        }
      }
      return tx.mapLocation.update({
        where: { id: row.id }, select: privateFields,
        data: { recoveredDiscovery: Prisma.DbNull, published, revision: { increment: 1 } },
      });
    });
    res.set('Cache-Control', 'private, no-store').json({ location });
    if (publicChanged) await bestEffort('map discoveries refreshed', () =>
      emitToMapReaders(getSocketInstance(), campaignId, mapId, 'location-discoveries.updated', { campaignId, mapId }));
  } catch (error) {
    if (!(error instanceof LocationError || error instanceof DisclosureError)) throw error;
    res.status(error.status).json({ message: error.message });
  }
}
