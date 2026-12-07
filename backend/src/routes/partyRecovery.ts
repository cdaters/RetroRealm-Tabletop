import { Router, type Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { campaignGM } from '../middleware/compose';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { partyDecision, RecoveryConflict, resolveParty, reviewPartyRow } from '../services/partyRecovery';
import { withMapsLocked } from '../utils/mapTokens';
import { MAX_CHARACTERS_PER_USER } from './characters';
import { bestEffort, broadcastToCampaign, getSocketInstance } from '../websocket/utils';
import { broadcastMapData } from '../websocket/shared';
import { resendInitiative } from '../websocket/handlers/initiative';

const router = Router();
router.get('/:campaignId/party-recovery', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const campaignId = req.params.campaignId;
  const rows = await prisma.partyRecovery.findMany({ where: { campaignId, decision: { equals: Prisma.DbNull } },
    orderBy: [{ ownerSlot: 'asc' }, { name: 'asc' }, { id: 'asc' }] });
  const characters = rows.length ? await prisma.character.findMany({ where: { campaignId, gameSystem: 'SHADOWDARK',
    user: { campaignMemberships: { some: { campaignId, role: { in: ['PLAYER','GM'] } } } } },
    select: { id: true, name: true, userId: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }) : [];
  res.set('Cache-Control','private, no-store').json({ entries: rows.map(reviewPartyRow), characters });
});

router.post('/:campaignId/party-recovery/:id', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = partyDecision.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: 'Review the sheet and token assignments.' }); return; }
  const { campaignId, id } = req.params;
  const maps = await prisma.map.findMany({ where: { campaignId }, select: { id: true } });
  try {
    const changed = await withMapsLocked(maps.map(m => m.id), tx => resolveParty(tx, campaignId, req.session.userId!, id, parsed.data, MAX_CHARACTERS_PER_USER));
    if (changed) await bestEffort('refresh restored party', async () => {
      broadcastToCampaign(campaignId, 'roster.updated', { campaignId });
      const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMap: true } });
      if (campaign?.currentMap) await broadcastMapData(getSocketInstance(), campaignId, campaign.currentMap);
      await resendInitiative(campaignId);
    });
    res.sendStatus(204);
  } catch (error) {
    if (!(error instanceof RecoveryConflict)) throw error;
    res.status(409).json({ message: error.message });
  }
});
export default router;
