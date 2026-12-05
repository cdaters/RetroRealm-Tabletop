import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { z } from 'zod';
import { prisma } from '../config/database';
import { campaignGM, campaignMember } from '../middleware/compose';
import { withMapsLocked } from '../utils/mapTokens';
import { addToMemberCharacters, holdCharacter, removeFromMemberCharacters } from '../utils/memberCharacters';
import { readTokens, toJson } from '../utils/prisma-json';
import { holdOwnerCreates } from '../utils/ownerLimit';
import { MAX_CHARACTERS_PER_USER } from './characters';
import { bestEffort, broadcastToCampaign, getSocketInstance } from '../websocket/utils';
import { broadcastMapData } from '../websocket/shared';
import { resendInitiative } from '../websocket/handlers/initiative';

const router = Router();
const payload = z.strictObject({ characterId: z.uuid(), toUserId: z.uuid() });

router.get('/:campaignId/character-handoffs', campaignMember, async (req: AuthenticatedRequest, res: Response) => {
  const campaignId = req.params.campaignId,
    userId = req.session.userId!;
  const offers = await prisma.characterHandoff.findMany({
    where: { campaignId, toUserId: userId, expiresAt: { gt: new Date() }, character: { campaignId } },
    select: { id: true, character: { select: { name: true } } },
  });
  res.json({ offers: offers.map((o) => ({ id: o.id, name: o.character.name })) });
});

router.post('/:campaignId/character-handoffs', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const input = payload.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: 'Choose a character and a player.' });
    return;
  }
  const campaignId = req.params.campaignId,
    offeredBy = req.session.userId!;
  const { characterId, toUserId } = input.data;
  const [character, to] = await Promise.all([
    prisma.character.findFirst({
      where: { id: characterId, campaignId },
      select: { userId: true, updatedAt: true },
    }),
    prisma.campaignMembership.findUnique({
      where: { userId_campaignId: { userId: toUserId, campaignId } },
      select: { role: true },
    }),
  ]);
  if (!character || to?.role !== 'PLAYER' || character.userId === toUserId) {
    res.status(409).json({ message: 'Choose a different player currently in this campaign.' });
    return;
  }
  const offer = {
    id: randomUUID(),
    campaignId,
    offeredBy,
    fromUserId: character.userId,
    toUserId,
    sheetVersion: character.updatedAt,
    expiresAt: new Date(Date.now() + 86400000),
  };
  await prisma.characterHandoff.upsert({
    where: { characterId },
    create: { ...offer, characterId },
    update: offer,
  });
  await bestEffort('refresh roster offers', async () => {
    broadcastToCampaign(campaignId, 'roster.updated', { campaignId });
  });
  res.status(201).json({ id: offer.id });
});

router.post('/:campaignId/character-handoffs/:id/answer', campaignMember, async (req: AuthenticatedRequest, res: Response) => {
  const campaignId = req.params.campaignId,
    id = req.params.id,
    userId = req.session.userId!;
  if (!z.strictObject({ accept: z.boolean() }).safeParse(req.body).success) {
    res.status(400).json({ message: 'Choose accept or decline.' });
    return;
  }
  const eligible = { id, campaignId, toUserId: userId, expiresAt: { gt: new Date() } };
  const offer = await prisma.characterHandoff.findFirst({ where: eligible });
  if (!offer) {
    res.status(404).json({ message: 'This handoff is unavailable.' });
    return;
  }
  if (!req.body.accept) {
    await prisma.characterHandoff.deleteMany({ where: eligible });
    res.sendStatus(204);
    return;
  }

  const maps = await prisma.map.findMany({ where: { campaignId }, select: { id: true } });
  const mapIds = maps.map((m) => m.id);
  const result = await withMapsLocked(mapIds, async (tx) => {
    await holdCharacter(tx, offer.characterId);
    // Lock memberships through commit to serialize a handoff with a kick or demotion.
    const seats = await tx.$queryRaw<Array<{ userId: string; role: string }>>`
      SELECT "userId", role FROM "CampaignMembership" WHERE "campaignId"=${campaignId}
      AND "userId" IN (${userId},${offer.offeredBy}) ORDER BY "userId" FOR SHARE`;
    if (
      !seats.some((s) => s.userId === userId && s.role === 'PLAYER') ||
      !seats.some((s) => s.userId === offer.offeredBy && s.role === 'GM')
    )
      return 'Campaign roles changed. Ask the GM for a new offer.';
    const character = await tx.character.findFirst({
      where: { id: offer.characterId, campaignId, userId: offer.fromUserId, updatedAt: offer.sheetVersion },
    });
    if (!character) return 'The sheet changed. Review the character and request a new offer.';
    const bound = await tx.$queryRaw<
      Array<{ id: string; campaignId: string }>
    >`SELECT id,"campaignId" FROM "Map"
      WHERE tokens @> ${JSON.stringify([{ characterId: character.id }])}::jsonb`;
    if (bound.some((m) => m.campaignId !== campaignId || !mapIds.includes(m.id)))
      return 'Review linked tokens in other or newly created maps before transferring.';
    await holdOwnerCreates(tx, 'characters', userId);
    if ((await tx.character.count({ where: { userId } })) >= MAX_CHARACTERS_PER_USER)
      return 'This player has reached the character limit.';
    const claimed = await tx.characterHandoff.deleteMany({
      where: { ...eligible, expiresAt: { gt: new Date() } },
    });
    if (!claimed.count) return 'This offer has been replaced or withdrawn.';
    await tx.character.update({ where: { id: character.id }, data: { userId } });
    await removeFromMemberCharacters(tx, offer.fromUserId, campaignId, character.id);
    await addToMemberCharacters(tx, userId, campaignId, character.id);
    for (const m of bound) {
      const row = await tx.map.findUniqueOrThrow({ where: { id: m.id }, select: { tokens: true } });
      const tokens = readTokens(row.tokens).map((t) =>
        t.characterId === character.id && (!t.controlledBy || t.controlledBy === offer.fromUserId)
          ? { ...t, controlledBy: userId }
          : t,
      );
      await tx.map.update({ where: { id: m.id }, data: { tokens: toJson(tokens) } });
    }
    return null;
  });
  if (result) {
    res.status(409).json({ message: result });
    return;
  }
  await bestEffort('refresh transferred character', async () => {
    broadcastToCampaign(campaignId, 'roster.updated', {
      campaignId,
      characterId: offer.characterId,
      userId,
      action: 'character.assigned',
    });
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { currentMap: true },
    });
    if (campaign?.currentMap) await broadcastMapData(getSocketInstance(), campaignId, campaign.currentMap);
    await resendInitiative(campaignId);
  });
  res.sendStatus(204);
});
export default router;
