import { Router, type Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { campaignGM } from '../middleware/compose';
import { tabletopView } from '../services/tabletopView';

const router = Router();
const digest = (key: string) => createHash('sha256').update(key).digest('hex');

router.post('/:campaignId/tabletop/pair', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const key = randomBytes(32).toString('hex');
  const campaignId = req.params.campaignId;
  const keyHash = digest(key);
  await prisma.tabletopDisplay.upsert({
    where: { campaignId },
    create: { campaignId, keyHash },
    update: { keyHash },
  });
  res.set('Cache-Control', 'no-store').json({ key });
});

router.delete('/:campaignId/tabletop/pair', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  await prisma.tabletopDisplay.deleteMany({ where: { campaignId: req.params.campaignId } });
  res.sendStatus(204);
});

const camera = z
  .object({
    mapId: z.string().uuid(),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    zoom: z.number().min(1).max(8),
    follow: z.boolean(),
  })
  .strict();

router.put('/:campaignId/tabletop/camera', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = camera.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: 'Choose a valid display view.' });
    return;
  }
  const updated = await prisma.tabletopDisplay.updateMany({
    where: { campaignId: req.params.campaignId, campaign: { currentMapId: parsed.data.mapId } },
    data: { camera: parsed.data },
  });
  res.sendStatus(updated.count ? 204 : 409);
});

// A display secret is recognized only by this read endpoint. It never signs
// an application session, grants an asset URL or joins a campaign socket.
router.get('/:campaignId/tabletop/view', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const campaignId = req.params.campaignId;
  const key = /^Bearer ([a-f0-9]{64})$/.exec(req.get('authorization') ?? '')?.[1];
  if (!key) {
    res.sendStatus(401);
    return;
  }
  const row = await prisma.tabletopDisplay.findFirst({
    where: { campaignId, keyHash: digest(key) },
    select: {
      camera: true,
      campaign: { select: { spiritLayerEnabled: true, currentMap: true } },
    },
  });
  if (!row) {
    res.sendStatus(401);
    return;
  }
  const map = row.campaign.currentMap;
  const selected = camera.safeParse(row.camera);
  const scene =
    map && map.campaignId === campaignId
      ? await tabletopView(
          map,
          row.campaign.spiritLayerEnabled,
          typeof req.query.terrain === 'string' ? req.query.terrain : undefined,
        )
      : null;
  // Rendering a new bitmap can outlast a map switch or revocation. Discard
  // that result before sending any pixels from the previous presentation.
  if (scene && map) {
    const current = await prisma.tabletopDisplay.count({
      where: {
        campaignId,
        keyHash: digest(key),
        campaign: {
          spiritLayerEnabled: row.campaign.spiritLayerEnabled,
          currentMap: { id: map.id, updatedAt: map.updatedAt },
        },
      },
    });
    if (!current) {
      res.sendStatus(409);
      return;
    }
  }
  res.json({
    scene,
    camera: selected.success && selected.data.mapId === scene?.id ? selected.data : null,
    serverTime: Date.now(),
  });
});

export default router;
