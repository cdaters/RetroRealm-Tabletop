import { Router, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { campaignGM } from '../middleware/compose';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { applySoloLuck, luckCommand, readSoloLuck, SoloLuckError } from '../services/soloLuck';
import { oracleInput, resolveOracle } from '../services/soloOracle';

import { advanceExploration, releaseRoundCombat, soloRoundState, SoloRoundError, updateSoloWorkspace } from '../services/soloRounds';
import { sendSoloRoundUpdate } from '../websocket/soloRounds';
import { bestEffort, getSocketInstance } from '../websocket/utils';

const router = Router();
const choice = z.object({ enabled: z.boolean() }).strict();

router.get('/:campaignId/solo-workspace', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const campaign = await prisma.campaign.findFirst({
    where: { id: req.params.campaignId, gameSystem: 'SHADOWDARK' },
    select: { soloWorkspaceEnabled: true },
  });
  if (!campaign) { res.status(404).json({ message: 'SoloDark tools are available in Shadowdark campaigns.' }); return; }
  res.set('Cache-Control', 'private, no-store').json({ enabled: campaign.soloWorkspaceEnabled });
});

router.put('/:campaignId/solo-workspace', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const input = choice.safeParse(req.body);
  if (!input.success) { res.status(400).json({ message: 'Choose whether to enable the solo workspace.' }); return; }
  const { enabled } = input.data;
  try {
    if (!await updateSoloWorkspace(req.params.campaignId, enabled)) {
      res.status(404).json({ message: 'SoloDark tools are available in Shadowdark campaigns.' });
      return;
    }
  } catch (error) {
    if (!(error instanceof SoloRoundError)) throw error;
    res.status(409).json({ message: error.message });
    return;
  }
  res.json({ enabled });
});

router.post('/:campaignId/solo-workspace/oracle', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const input = oracleInput.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: input.error.issues[0]?.message ?? 'Enter a question and valid dice.' });
    return;
  }
  const campaign = await prisma.campaign.findFirst({
    where: { id: req.params.campaignId, gameSystem: 'SHADOWDARK', soloWorkspaceEnabled: true },
    select: { id: true },
  });
  if (!campaign) { res.status(409).json({ message: 'Enable the solo workspace to use the Oracle.' }); return; }
  res.set('Cache-Control', 'private, no-store').json(resolveOracle(input.data));
});

const advance = z.object({ expectedRound: z.number().int().nonnegative().max(2147483646) }).strict();
const recover = z.object({ encounter: z.string().uuid() }).strict();

function roundsRoute(work: (req: AuthenticatedRequest) => Promise<unknown>) {
  return async (req: AuthenticatedRequest, res: Response) => {
    try {
      res.set('Cache-Control', 'private, no-store').json(await work(req));
    } catch (error) {
      if (!(error instanceof SoloRoundError)) throw error;
      res.status(409).json({ message: error.message });
    }
  };
}

const roundPath = '/:campaignId/solo-workspace/round-lights';
router.get(roundPath, campaignGM, roundsRoute(req => soloRoundState(req.params.campaignId)));
router.put(roundPath, campaignGM, roundsRoute(async req => {
  const input = choice.safeParse(req.body);
  if (!input.success) throw new SoloRoundError('Choose a lighting policy.');
  const id = req.params.campaignId;
  const state = await soloRoundState(id, input.data.enabled);
  await bestEffort('solo round policy', () => sendSoloRoundUpdate(getSocketInstance(), id));
  return state;
}));
router.post(roundPath + '/advance', campaignGM, roundsRoute(async req => {
  const input = advance.safeParse(req.body);
  if (!input.success) throw new SoloRoundError('Choose the current exploration round.');
  const id = req.params.campaignId;
  const completed = await advanceExploration(id, input.data.expectedRound);
  await bestEffort('solo exploration round', () => sendSoloRoundUpdate(getSocketInstance(), id, completed));
  return completed.state;
}));
router.post(roundPath + '/recover', campaignGM, roundsRoute(async req => {
  const input = recover.safeParse(req.body);
  if (!input.success) throw new SoloRoundError('Choose the interrupted encounter to recover.');
  const id = req.params.campaignId;
  const state = await releaseRoundCombat(id, input.data.encounter, true);
  await bestEffort('solo encounter recovery', () => sendSoloRoundUpdate(getSocketInstance(), id));
  return state;
}));

const luckPath = '/:campaignId/solo-workspace/luck';
router.get(luckPath, campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    res.set('Cache-Control', 'private, no-store').json(await readSoloLuck(req.params.campaignId, req.session.userId!));
  } catch (error) {
    if (!(error instanceof SoloLuckError)) throw error;
    res.status(409).json({ message: error.message });
  }
});
router.post(luckPath, campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const input = luckCommand.safeParse(req.body);
  if (!input.success) { res.status(400).json({ message: 'Enter a valid SoloDark luck command.' }); return; }
  try {
    res.set('Cache-Control', 'private, no-store').json(await applySoloLuck(req.params.campaignId, req.session.userId!, input.data));
  } catch (error) {
    if (!(error instanceof SoloLuckError)) throw error;
    res.status(409).json({ message: error.message });
  }
});

const gameTime = '/:campaignId/solo-workspace/game-time';
const maxGameMinute = 2147483647;
const timeChange = z.object({
  expectedMinute: z.number().int().min(0).max(maxGameMinute).nullable(),
  minute: z.number().int().min(0).max(maxGameMinute),
}).strict();

router.get(gameTime, campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const campaign = await prisma.campaign.findFirst({
    where: { id: req.params.campaignId, gameSystem: 'SHADOWDARK', soloWorkspaceEnabled: true },
    select: { soloGameMinute: true },
  });
  if (!campaign) { res.status(409).json({ message: 'Enable the SoloDark workspace to track game time.' }); return; }
  res.set('Cache-Control', 'private, no-store').json({ minute: campaign.soloGameMinute });
});

router.put(gameTime, campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const input = timeChange.safeParse(req.body);
  if (!input.success) { res.status(400).json({ message: 'Enter a valid game time.' }); return; }
  const { expectedMinute, minute } = input.data;
  const updated = await prisma.campaign.updateMany({
    where: { id: req.params.campaignId, gameSystem: 'SHADOWDARK', soloWorkspaceEnabled: true,
      soloGameMinute: expectedMinute, memberships: { some: { userId: req.session.userId!, role: 'GM' } } },
    data: { soloGameMinute: minute },
  });
  if (!updated.count) { res.status(409).json({ message: 'Game time changed. Refresh the exploration tools.' }); return; }
  res.set('Cache-Control', 'private, no-store').json({ minute });
});

export default router;
