import { creatureTemplates } from './creatureImport';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database';
import logger from '../../utils/logger';
import { packId } from './contentSchema';
import { campaignSources, changePolicy, checkRevision, describePack, LibraryRefusal, previewPack, readLibrary, saveLibrary } from './contentLibrary';

type Handler = RequestHandler<Record<string, string>>;
const handle = (action: Handler): Handler => async (req, res, next) => {
  try { return await action(req, res, next); }
  catch (error) {
    if (error instanceof LibraryRefusal) return res.status(error.status).json({ message: error.message });
    if (error instanceof z.ZodError) return res.status(400).json({ message: 'Invalid library request.' });
    logger.warn('Shadowdark content library unavailable', { reason: error instanceof Error ? error.name : 'Unknown' });
    return res.status(503).json({ message: 'Content library unavailable. Check database access and the configured manifest.' });
  }
};
const revision = z.string().min(1).max(64);
const install = z.strictObject({ revision, pack: z.unknown(), confirm: z.boolean() });
const policy = z.strictObject({ revision, id: packId, shareable: z.boolean(), personal: z.boolean() });
const sources = z.strictObject({ revision, sources: z.array(packId).max(32) });

export const listPacks = handle(async (_req, res) => {
  const { manifest, revision, managed, registry } = await readLibrary();
  const counts = registry.browserCounts('personal');
  const campaigns = Object.values(manifest.campaigns ?? {});
  res.json({ revision, managed, packs: manifest.packs.map(pack => ({
    ...describePack(pack), available: counts.get(pack.id) ?? 0, shareable: manifest.browserShareable?.includes(pack.id) ?? false,
    personal: manifest.personal.includes(pack.id), campaigns: campaigns.filter(ids => ids.includes(pack.id)).length,
  })) });
});

export const importPack = handle(async (req, res) => {
  const body = install.parse(req.body);
  const current = await readLibrary();
  checkRevision(current, body.revision);
  const { next, pack, previousVersion } = previewPack(current.manifest, body.pack);
  if (body.confirm) await saveLibrary(current, next);
  res.json({ pack, previousVersion, installed: body.confirm });
});

export const setPackPolicy = handle(async (req, res) => {
  const body = policy.parse(req.body);
  const current = await readLibrary();
  checkRevision(current, body.revision);
  await saveLibrary(current, changePolicy(current.manifest, body.id, body.shareable, body.personal));
  res.status(204).end();
});

async function campaignLibrary(id: string) {
  const campaign = await prisma.campaign.findUnique({ where: { id }, select: { gameSystem: true } });
  if (campaign?.gameSystem !== 'SHADOWDARK') throw new LibraryRefusal('Shadowdark campaign required.', 404);
  return readLibrary();
}

export const listCampaignPacks = handle(async (req, res) => {
  const id = req.params.campaignId;
  const { revision, manifest, managed, registry } = await campaignLibrary(id);
  const counts = registry.browserCounts(id);
  const bestiaries = new Set(registry.creaturePacks(id).map(pack => pack.id));
  res.json({ revision, managed, packs: manifest.packs.filter(pack => manifest.browserShareable?.includes(pack.id)).map(pack => ({
    id: pack.id, name: pack.name, version: pack.version, creatureCount: bestiaries.has(pack.id) ? pack.creatures?.length ?? 0 : 0, available: counts.get(pack.id) ?? 0, enabled: manifest.campaigns?.[id]?.includes(pack.id) ?? false,
  })) });
});

export const setCampaignPacks = handle(async (req, res) => {
  const body = sources.parse(req.body);
  const id = req.params.campaignId;
  const current = await campaignLibrary(id);
  if (!current.managed) throw new LibraryRefusal('Ask an administrator to enable library management first.', 409);
  checkRevision(current, body.revision);
  await saveLibrary(current, campaignSources(current.manifest, id, body.sources));
  res.status(204).end();
});

export const searchCampaignMagicItems = handle(async (req, res) => {
  const campaignId = req.params.campaignId;
  const query = z.string().trim().max(160).parse(req.query.q ?? '').toLowerCase();
  const { registry } = await campaignLibrary(campaignId);
  const matches = registry.gmMagicItems(campaignId).filter(item =>
    [item.policy.identifiedName, item.appearance, item.source].some(text => text.toLowerCase().includes(query)));
  matches.sort((a, b) => a.policy.identifiedName.localeCompare(b.policy.identifiedName) || a.id.localeCompare(b.id));
  res.set('Cache-Control', 'private, no-store').json({ items: matches.slice(0, 24), more: matches.length > 24 });
});

export const importCampaignCreatures = handle(async (req, res) => {
  const { id, revision: expected } = z.strictObject({ id: packId, revision }).parse(req.body);
  const campaign = req.params.campaignId;
  const current = await campaignLibrary(campaign);
  checkRevision(current, expected);
  const pack = current.registry.creaturePacks(campaign).find(pack => pack.id === id);
  if (!pack) throw new LibraryRefusal('Creature source unavailable in this campaign.', 404);
  const data = creatureTemplates(pack, campaign);
  const result = await prisma.creatureTemplate.createMany({ data, skipDuplicates: true });
  res.json({ added: result.count, existing: data.length - result.count });
});
