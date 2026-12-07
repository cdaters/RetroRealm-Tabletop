import type { Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { toJson } from '../utils/prisma-json';
import { parcelContents, parcelDraft, reviewParcel } from '../services/treasureParcels';

import { AwardError, confirmAward, handleTreasureAward, previewAward } from '../services/treasureAwards';

const revision = z.number().int().nonnegative();
const command = z.discriminatedUnion('action', [
  previewAward, confirmAward,
  z.strictObject({ action: z.literal('save'), id: z.uuid(), revision: revision.nullable(), parcel: parcelDraft }),
  z.strictObject({ action: z.literal('delete'), id: z.uuid(), revision }),
  z.strictObject({ action: z.literal('review'), id: z.uuid(), revision, recipients: z.number().int().min(1).max(64),
    xpOverride: z.number().int().min(0).max(999999).nullable() }),
]);

export async function listTreasureParcels(req: AuthenticatedRequest, res: Response) {
  const campaignId = req.params.campaignId;
  const workspace = await prisma.campaign.findFirst({ where: { id: campaignId,
    memberships: { some: { userId: req.session.userId!, role: 'GM' } } }, select: {
    characters: { where: { gameSystem: 'SHADOWDARK', user: { campaignMemberships: { some: { campaignId, role: { in: ['PLAYER', 'GM'] } } } } },
      select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] },
    treasureAwards: { select: { requestId: true, createdAt: true, summary: true }, orderBy: { createdAt: 'desc' }, take: 20 },
    treasureParcels: { orderBy: [{ name: 'asc' }, { id: 'asc' }] },
    encounterGroups: { select: { id: true, name: true }, orderBy: { name: 'asc' } },
    maps: { where: { locations: { some: {} } }, select: { id: true, name: true, locations: {
      select: { id: true, number: true, title: true }, orderBy: { number: 'asc' },
    } }, orderBy: { name: 'asc' } },
  } });
  if (!workspace) return res.status(404).json({ message: 'Campaign unavailable.' });
  return res.set('Cache-Control', 'private, no-store').json(workspace);
}

class ParcelError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export async function writeTreasureParcel(req: AuthenticatedRequest, res: Response) {
  const parsed = command.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0].message });
  const c = parsed.data;
  const { campaignId } = req.params;
  try {
    if (c.action === 'award' || c.action === 'preview-award') {
      return res.set('Cache-Control', 'private, no-store').json(await handleTreasureAward(campaignId, req.session.userId!, c));
    }
    const result = await prisma.$transaction(async tx => {
      const campaign = await tx.campaign.findFirst({ where: { id: campaignId,
        memberships: { some: { userId: req.session.userId!, role: 'GM' } } }, select: { gameSystem: true } });
      if (!campaign) throw new ParcelError('Campaign unavailable.', 404);
      const where = { id: c.id, campaignId };
      if (c.action === 'review') {
        const current = await tx.treasureParcel.findFirst({ where: { ...where, revision: c.revision } });
        if (!current) throw new ParcelError('The parcel changed. Reload it before reviewing.');
        return reviewParcel(parcelContents.parse(current.contents), c.recipients, campaign.gameSystem === 'SHADOWDARK', c.xpOverride);
      }
      if (c.action === 'delete') {
        if (!(await tx.treasureParcel.deleteMany({ where: { ...where, revision: c.revision } })).count)
          throw new ParcelError('Reload the changed parcel.');
        return { id: c.id };
      }
      const { locationId, encounterId, contents } = c.parcel;
      if (locationId && !await tx.mapLocation.findFirst({ where: { id: locationId, map: { campaignId } }, select: { id: true } }))
        throw new ParcelError('Choose a room in this campaign.', 400);
      if (encounterId && !await tx.encounterGroup.findFirst({ where: { id: encounterId, campaignId }, select: { id: true } }))
        throw new ParcelError('Choose an encounter in this campaign.', 400);
      const data = { ...c.parcel, contents: toJson(contents) };
      if (c.revision === null) await tx.treasureParcel.create({ data: { ...where, ...data } });
      else if (!(await tx.treasureParcel.updateMany({ where: { ...where, revision: c.revision },
        data: { ...data, revision: { increment: 1 } } })).count) throw new ParcelError('Reload the changed parcel.');
      return { id: c.id };
    });
    return res.set('Cache-Control', 'private, no-store').json(result);
  } catch (err) {
    if (err instanceof ParcelError || err instanceof AwardError) return res.status(err.status).json({ message: err.message });
    if (err instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003'].includes(err.code))
      return res.status(409).json({ message: 'The parcel or one of its links changed. Reload the treasure list.' });
    throw err;
  }
}
