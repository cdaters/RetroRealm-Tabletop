import { getSocketInstance, bestEffort } from '../websocket/utils';
import { broadcastMapData } from '../websocket/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { tabletopView } from '../services/tabletopView';
import { withMapsLocked } from '../utils/mapTokens';
import { toJson } from '../utils/prisma-json';
import { fitsIlluminationMap, illuminationRegions, regionalAmbient } from '../validators/illuminationPlan';

const revisionNumber = z.number().int().min(0).max(2147483646);
const edit = z.strictObject({ revision: revisionNumber, regions: illuminationRegions });
const present = z.strictObject({
  action: z.enum(['apply', 'apply-with-players', 'withdraw']),
  revision: revisionNumber,
  presentationVersion: revisionNumber,
});
const planFields = { revision: true, regions: true, presentationVersion: true, appliedRevision: true, includePersonalViews: true } as const;

function gmPlan(plan: { revision: number; regions: unknown; presentationVersion: number; appliedRevision: number | null; includePersonalViews: boolean } | null) {
  if (!plan) return { revision: 0, regions: [] };
  const { revision, regions, presentationVersion, appliedRevision } = plan;
  return { revision, regions, ...(presentationVersion && { presentationVersion, appliedRevision }), ...(plan.includePersonalViews && { includePersonalViews: true }) };
}

export async function readIlluminationPlan(req: AuthenticatedRequest, res: Response) {
  const { id, campaignId } = req.params;
  const map = await prisma.map.findFirst({
    where: { id, campaignId },
    select: { illuminationPlan: { select: planFields } },
  });
  res.set('Cache-Control', 'private, no-store');
  if (!map) { res.sendStatus(404); return; }
  res.json(gmPlan(map.illuminationPlan));
}

export async function saveIlluminationPlan(req: AuthenticatedRequest, res: Response) {
  const input = z.union([edit, present]).safeParse(req.body);
  if (!input.success) { res.status(400).json({ message: 'Check the lighting revision and region coordinates.' }); return; }
  const { id, campaignId } = req.params;
  const command = input.data;
  const result = await withMapsLocked([id], async tx => {
    const map = await tx.map.findFirst({
      where: { id, campaignId, campaign: { memberships: { some: { userId: req.session.userId, role: 'GM' } } } },
      select: { width: true, height: true, lightingEnabled: true, illuminationPlan: { select: planFields } },
    });
    if (!map) return { status: 404, body: { message: 'Map unavailable.' } };
    const plan = map.illuminationPlan;
    if ((plan?.revision ?? 0) !== command.revision) {
      return { status: 409, body: { message: 'The lighting plan changed. Reopen it to review the saved regions.' } };
    }
    if ('action' in command) {
      if (!plan || plan.presentationVersion !== command.presentationVersion) {
        return { status: 409, body: { message: 'The display settings changed. Reopen the plan.' } };
      }
      const applying = command.action !== 'withdraw';
      if (applying && (!map.lightingEnabled || !fitsIlluminationMap(illuminationRegions.parse(plan.regions), map.width, map.height))) {
        return { status: 409, body: { message: 'Enable dynamic lighting and check the saved region bounds before applying.' } };
      }
      // Advance the map version when the approved audience changes, even if its tokens stayed still.
      await tx.map.update({ where: { id }, data: { updatedAt: new Date(), ...(command.action === 'apply-with-players' && { protectedArtwork: true }) } });
      const changed = await tx.mapIlluminationPlan.update({
        where: { mapId: id },
        data: {
          presentationVersion: { increment: 1 },
          includePersonalViews: command.action === 'apply-with-players',
          appliedRevision: applying ? plan.revision : null,
          appliedRegions: applying ? toJson(plan.regions) : [],
        },
        select: planFields,
      });
      return { status: 200, body: gmPlan(changed) };
    }
    if (!fitsIlluminationMap(command.regions, map.width, map.height)) {
      return { status: 400, body: { message: 'Keep every corner on the map.' } };
    }
    const data = { revision: command.revision + 1, regions: toJson(command.regions) };
    const saved = await tx.mapIlluminationPlan.upsert({
      where: { mapId: id }, create: { mapId: id, ...data }, update: data, select: planFields,
    });
    return { status: 200, body: gmPlan(saved) };
  });
  if (result.status === 200 && 'action' in command) {
    await bestEffort('Presenting the updated map artwork', async () => {
      const current = await prisma.map.findUnique({ where: { id } });
      if (current) await broadcastMapData(getSocketInstance(), campaignId, current, 'everyone');
    });
  }
  res.set('Cache-Control', 'private, no-store').status(result.status).json(result.body);
}

export async function previewPartyIllumination(req: AuthenticatedRequest, res: Response) {
  const { id, campaignId } = req.params;
  res.set('Cache-Control', 'private, no-store');
  const revision = z.coerce.number().int().nonnegative().safeParse(req.query.revision);
  if (!revision.success) { res.sendStatus(400); return; }
  const map = await prisma.map.findFirst({
    where: { id, campaignId },
    include: { illuminationPlan: { select: planFields }, campaign: { select: { spiritLayerEnabled: true } } },
  });
  if (!map) { res.sendStatus(404); return; }
  if ((map.illuminationPlan?.revision ?? 0) !== revision.data) { res.sendStatus(409); return; }
  if (!map.lightingEnabled) { res.status(409).json({ message: 'Enable dynamic lighting to preview party vision.' }); return; }
  const ambient = regionalAmbient(map, map.illuminationPlan?.regions ?? []);
  const scene = await tabletopView(map, map.campaign.spiritLayerEnabled, undefined, ambient);
  res.type('image/png').send(Buffer.from(scene.terrain.data!, 'base64'));
}
