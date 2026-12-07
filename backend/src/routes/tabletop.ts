import { artworkLayers, scenePictureVersion } from '../services/playerMapArtwork';
import { canReadAssetAtScope } from '../services/permissions';
import { sendImageAsset } from '../utils/sendImageAsset';
import { storedFilePath } from '../utils/storedPath';
import { extractAssetId } from '../utils/asset-urls';
import { loadLightClocks } from '../services/lightClocks';
import { clockRemaining } from '../utils/mapLights';
import { regionalAmbient } from '../validators/illuminationPlan';
import { Router, type Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { campaignGM, campaignMember } from '../middleware/compose';
import { visibleDiscoveries, discoveryPicture } from '../services/roomDisclosures';
import { playerAmbient, sceneVisibility, approvedLighting } from '../services/sceneVisibility';
import { sceneTerrain, tabletopView } from '../services/tabletopView';

import { readTokens } from '../utils/prisma-json';
import { seesCurrentPlane, wallsSentTo, wallSentTo } from '../utils/spirit-layer';

import { tabletopAudio } from '../services/tabletopAudio';
import { streamAudioFile } from '../utils/streamAudioFile';

const router = Router();
const digest = (key: string) => createHash('sha256').update(key).digest('hex');

// The display secret stays in the Authorization header. Audio elements use a separate,
// narrowly scoped HTTP-only cookie because they cannot set request headers.
router.get('/:campaignId/tabletop/audio', async (req,res) => {
  res.set('Cache-Control','private, no-store');
  const pair = /^Bearer ([a-f0-9]{64})$/.exec(req.get('authorization') ?? '')?.[1];
  if (!pair) return res.sendStatus(401);
  const result = await tabletopAudio(req.params.campaignId,{pair});
  if (!result) return res.sendStatus(401);
  res.cookie('tabletopAudio',result.cookie,{httpOnly:true,sameSite:'strict',secure:req.secure,
    path:'/api/campaigns/'+req.params.campaignId+'/tabletop/audio/media'});
  return res.json({voices:result.voices,master:result.master,serverTime:result.serverTime});
});

router.get('/:campaignId/tabletop/audio/media/:grant', async (req,res) => {
  res.set('Cache-Control','private, no-store');
  const cookie = /(?:^|;\s*)tabletopAudio=([a-f0-9]{64})(?:;|$)/.exec(req.get('cookie')??'')?.[1];
  if (!cookie || !/^[a-f0-9]{64}$/.test(req.params.grant)) return res.sendStatus(404);
  const result = await tabletopAudio(req.params.campaignId,{cookie,media:req.params.grant});
  return result?.asset ? streamAudioFile(req,res,result.asset) : res.sendStatus(404);
});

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

// A display secret is recognized by the display read endpoints. It never signs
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
      campaign: { select: { spiritLayerEnabled: true, currentMap: { include: { illuminationPlan: {
        select: { appliedRevision: true, appliedRegions: true, presentationVersion: true },
      } } }, roundLights: true, lightRound: true } },
    },
  });
  if (!row) {
    res.sendStatus(401);
    return;
  }
  const map = row.campaign.currentMap;
  const viewer = { displayHash: digest(key) };
  if (req.query.picture !== undefined) {
    const grant = z.uuid().safeParse(req.query.picture);
    const bytes = map && map.id === req.query.map && grant.success && await discoveryPicture(campaignId, map.id, viewer, grant.data);
    if (!bytes) { res.sendStatus(404); return; }
    res.type('image/webp').send(bytes);
    return;
  }
  const selected = camera.safeParse(row.camera);
  const scene =
    map && map.campaignId === campaignId
      ? await tabletopView(
          map,
          row.campaign.spiritLayerEnabled,
          typeof req.query.terrain === 'string' ? req.query.terrain : undefined,
          map.illuminationPlan?.appliedRevision != null
            ? regionalAmbient(map, map.illuminationPlan.appliedRegions)
            : map.globalIllumination,
        )
      : null;
  const discoveries = scene && map ? await visibleDiscoveries(campaignId, map.id, viewer) : null;
  // Rendering a new bitmap can outlast a map switch or revocation. Discard
  // that result before sending any pixels from the previous presentation.
  if (scene && map) {
    const current = await prisma.tabletopDisplay.count({
      where: {
        campaignId,
        keyHash: digest(key),
        campaign: {
          spiritLayerEnabled: row.campaign.spiritLayerEnabled,
          currentMap: {
            id: map.id,
            updatedAt: map.updatedAt,
            illuminationPlan: map.illuminationPlan ? { presentationVersion: map.illuminationPlan.presentationVersion } : null,
          },
        },
      },
    });
    if (!current) {
      res.sendStatus(409);
      return;
    }
  }
  res.json({
    ...(discoveries?.length && { discoveries }),
    scene: scene && row.campaign.roundLights ? { ...scene, lightRound: row.campaign.lightRound } : scene,
    camera: selected.success && selected.data.mapId === scene?.id ? selected.data : null,
    serverTime: Date.now(),
  });
});

/** Signed-in player view. All perspective and audience decisions come from the current seat. */
async function personalSight(req: AuthenticatedRequest, res: Response) {
  res.set('Cache-Control', 'private, no-store');
  const { campaignId } = req.params;
  const userId = req.session.userId!;
  const terrainOnly = req.params.id !== undefined;
  const seat = await prisma.campaignMembership.findFirst({
    where: { campaignId, userId, role: terrainOnly ? { in: ['PLAYER', 'SPECTATOR'] } : 'PLAYER' },
    select: {
      id: true, role: true,
      campaign: { select: {
        spiritLayerEnabled: true, roundLights: true, lightRound: true,
        currentMap: { include: { illuminationPlan: {
          select: { appliedRegions: true, includePersonalViews: true, appliedRevision: true, presentationVersion: true },
        } } },
      } },
    },
  });
  if (!seat) { res.sendStatus(403); return; }
  const campaign = seat.campaign;
  const map = campaign.currentMap;
  const approved = map?.illuminationPlan;
  const usesRegions = map?.lightingEnabled && approved?.includePersonalViews && approved.appliedRevision !== null;
  if (terrainOnly && (!map?.protectedArtwork || req.params.id !== map.id || map.campaignId !== campaignId)) {
    res.sendStatus(404); return;
  }
  if (!map || map.campaignId !== campaignId || (!usesRegions && !map.explorePaths && !terrainOnly)) {
    res.json({ scene: null, camera: null, serverTime: Date.now() }); return;
  }
  if (seat.role === 'SPECTATOR') {
    // A seat without a viewpoint has an empty board, even on a map with lighting turned off.
    res.type('image/png').send(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=', 'base64'));
    return;
  }
  const spirit = seesCurrentPlane('PLAYER', campaign.spiritLayerEnabled, readTokens(map.tokens), userId);
  const previous = !terrainOnly && typeof req.query.terrain === 'string' ? req.query.terrain : undefined;
  const ambient = usesRegions ? regionalAmbient(map, approved.appliedRegions) : map.globalIllumination;
  const clocks = await loadLightClocks([map]);
  const scene = await tabletopView(map, spirit, previous, ambient, userId, clocks);
  const expected = req.query.v;
  if (terrainOnly && typeof expected === 'string' && /^[a-f0-9]{64}$/.test(expected) && expected !== scene.terrainVersion) {
    res.sendStatus(409); return;
  }
  if (clocks.size) {
    const latest = await loadLightClocks([map]);
    for (const [id, clock] of clocks) {
      if (latest.get(id)?.revision !== clock.revision ||
          (clockRemaining(clock, clock.serverTime) > 0) !== (clockRemaining(clock, Date.now()) > 0)) {
        res.sendStatus(409); return;
      }
    }
  }
  // Membership, token control or the presented map can change during bitmap rendering.
  const current = await prisma.campaignMembership.count({
    where: { id: seat.id, userId, campaignId, role: 'PLAYER', campaign: {
      spiritLayerEnabled: campaign.spiritLayerEnabled,
      currentMap: { id: map.id, updatedAt: map.updatedAt, illuminationPlan: approved ? { presentationVersion: approved.presentationVersion } : null },
    } },
  });
  if (!current) { res.sendStatus(409); return; }
  if (terrainOnly) {
    res.type('image/png').send(Buffer.from(scene.terrain.data!, 'base64')); return;
  }
  res.json({ scene: campaign.roundLights ? { ...scene, lightRound: campaign.lightRound } : scene, camera: null, serverTime: Date.now() });
}

/** Ordinary maps deliberately present their artwork to the current table. Bind that
 * grant to this map and layer so it cannot unlock the original in a protected scene. */
async function ordinaryScenePicture(req: AuthenticatedRequest, res: Response) {
  res.set('Cache-Control', 'private, no-store');
  const { campaignId, id } = req.params;
  const layer = artworkLayers.find(key => key === req.params.layer);
  const userId = req.session.userId!;
  if (!layer) { res.sendStatus(404); return; }
  const seat = await prisma.campaignMembership.findFirst({
    where: { campaignId, userId, campaign: { currentMapId: id } },
    select: { role: true, campaign: { select: { spiritLayerEnabled: true, currentMap: { select: {
      id: true, campaignId: true, updatedAt: true, protectedArtwork: true,
      imageUrl: true, baseLayerUrl: true, spiritLayerUrl: true, tokens: layer === 'spiritLayerUrl',
    } } } } },
  });
  const map = seat?.campaign.currentMap;
  const source = map?.[layer];
  const assetId = extractAssetId(source);
  if (!seat || !map || map.id !== id || map.campaignId !== campaignId || map.protectedArtwork ||
      !source || !assetId || req.query.v !== scenePictureVersion(source) ||
      (layer === 'spiritLayerUrl' && !seesCurrentPlane(seat.role, seat.campaign.spiritLayerEnabled, readTokens(map.tokens), userId))) {
    res.sendStatus(404); return;
  }
  const asset = await prisma.asset.findUnique({ where: { id: assetId, type: 'MAP' } });
  if (!asset || !await canReadAssetAtScope(asset, userId)) { res.sendStatus(404); return; }
  const current = await prisma.campaignMembership.count({ where: {
    userId, campaignId, role: seat.role, campaign: { spiritLayerEnabled: seat.campaign.spiritLayerEnabled,
      currentMap: { id, protectedArtwork: false, updatedAt: map.updatedAt } },
  } });
  if (!current) { res.sendStatus(409); return; }
  sendImageAsset(res, storedFilePath(asset.filePath));
}

const previewChoice = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('party') }),
  z.object({ kind: z.literal('player'), viewer: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('token'), viewer: z.string().max(200) }),
]);

async function livePlayerPreview(req: AuthenticatedRequest, res: Response) {
  res.set('Cache-Control', 'private, no-store');
  const choice = previewChoice.safeParse(req.query);
  if (!choice.success) { res.sendStatus(400); return; }
  const { campaignId, id } = req.params;
  const map = await prisma.map.findFirst({
    where: { id, campaignId, protectedArtwork: true, campaign: { currentMapId: id } },
    include: { illuminationPlan: approvedLighting, campaign: { select: { spiritLayerEnabled: true } } },
  });
  if (!map) { res.sendStatus(404); return; }
  const selected = choice.data;
  const player = selected.kind === 'player' ? selected.viewer : undefined;
  const token = selected.kind === 'token' ? selected.viewer : undefined;
  if (player && !await prisma.campaignMembership.count({ where: { campaignId, userId: player, role: 'PLAYER' } })) {
    res.sendStatus(404); return;
  }
  const pieces = readTokens(map.tokens);
  const selectedToken = token !== undefined && pieces.find(t => t.id === token && t.visible);
  if (token !== undefined && !selectedToken) { res.json({ terrain: null, tokens: [], doors: [] }); return; }
  const spirit = map.campaign.spiritLayerEnabled || (player
    ? seesCurrentPlane('PLAYER', false, pieces, player) : !!selectedToken && selectedToken.layer === 'spirit');
  const ambient = selected.kind === 'party' && map.explorePaths && map.illuminationPlan?.appliedRevision != null
    ? regionalAmbient(map, map.illuminationPlan.appliedRegions) : playerAmbient(map);
  const clocks = await loadLightClocks([map]);
  const scene = sceneVisibility(map, spirit, ambient, clocks, player, token);
  const previous = typeof req.query.terrain === 'string' ? req.query.terrain : undefined;
  const terrain = await sceneTerrain(map, spirit, scene.viewers, scene.lights, scene.fog, ambient, previous,
    token === undefined && scene.party.length ? scene.audience : undefined);
  const current = await prisma.map.count({ where: { id, updatedAt: map.updatedAt,
    illuminationPlan: map.illuminationPlan ? { presentationVersion: map.illuminationPlan.presentationVersion } : null,
    campaign: {
      currentMapId: id, spiritLayerEnabled: map.campaign.spiritLayerEnabled,
      AND: [
        { memberships: { some: { userId: req.session.userId!, role: 'GM' } } },
        ...(player ? [{ memberships: { some: { userId: player, role: 'PLAYER' as const } } }] : []),
      ],
    },
  } });
  if (clocks.size) {
    const latest = await loadLightClocks([map]);
    for (const [clockId, clock] of clocks) {
      if (latest.get(clockId)?.revision !== clock.revision ||
          (clockRemaining(clock, clock.serverTime) > 0) !== (clockRemaining(clock, Date.now()) > 0)) {
        res.sendStatus(409); return;
      }
    }
  }
  if (!current) { res.sendStatus(409); return; }
  const deadlines = [...clocks.values()].flatMap(clock => clock.deadline && clock.deadline > clock.serverTime ? [clock.deadline] : []);
  res.json({ terrain, tokens: scene.shown, doors: wallsSentTo('GM', map.wallSegments).filter(scene.identifiesDoor)
    .map(w => wallSentTo('PLAYER', w)), refreshInMs: deadlines.length ? Math.max(0, Math.min(...deadlines) - Date.now()) : null });
}

router.get('/:campaignId/personal-sight', campaignMember, personalSight);
router.get('/:campaignId/maps/:id/artwork/:layer', campaignMember, ordinaryScenePicture);
router.get('/:campaignId/maps/:id/terrain', campaignMember, personalSight);
router.get('/:campaignId/maps/:id/player-preview', campaignGM, livePlayerPreview);

export default router;
