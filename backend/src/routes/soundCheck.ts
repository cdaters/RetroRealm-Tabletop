import type { Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { readTokens } from '../utils/prisma-json';
import { seesCurrentPlane } from '../utils/spirit-layer';
import { positionalGain, soundFitsMap, soundPosition } from '../services/positionalSound';

const audition = soundPosition.extend({ mapId: z.uuid(), playerId: z.uuid().nullable() });

/** A GM can audition the level from a player's seat without sending any sound to that seat. */
export async function previewSoundPosition(req: AuthenticatedRequest, res: Response) {
  const body = audition.safeParse(req.body);
  if (!body.success) return res.status(400).json({ message: 'Choose a map square, hearing radius and listener.' });
  const source = body.data;
  const campaign = await prisma.campaign.findFirst({
    where: { id: req.params.campaignId, memberships: { some: { userId: req.session.userId, role: 'GM' } } },
    select: {
      spiritLayerEnabled: true,
      currentMap: { select: { id: true, width: true, height: true, gridSize: true, feetPerSquare: true, tokens: true, wallSegments: true } },
      memberships: { where: { userId: source.playerId ?? undefined, role: { in: ['PLAYER', 'SPECTATOR'] } }, take: source.playerId ? 1 : 0, select: { role: true } },
    },
  });
  if (!campaign) return res.sendStatus(403);
  const map = campaign.currentMap;
  if (!map || map.id !== source.mapId) return res.status(409).json({ message: 'The active map changed. Open the sound check on the current map.' });
  if (!soundFitsMap(source, map.width, map.height)) return res.status(400).json({ message: 'Choose a square inside this map.' });
  const seat = campaign.memberships[0];
  if (source.playerId && !seat) return res.status(404).json({ message: 'That listener is no longer at the table.' });
  const spirit = source.playerId ? seesCurrentPlane(seat.role, campaign.spiritLayerEnabled, readTokens(map.tokens), source.playerId) : campaign.spiritLayerEnabled;
  return res.set('Cache-Control', 'private, no-store').json({ gain: positionalGain(map, source, spirit, source.playerId ?? undefined) });
}
