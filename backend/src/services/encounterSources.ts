import type { CreatureTemplate, GameSystem, TokenTemplate } from '@prisma/client';
import { prisma } from '../config/database';
import { normalizeAssetUrl } from '../utils/asset-urls';
import { canReferenceAsset, isTokenPicture } from './permissions';
import { validateTokenShapes } from '../validators/tokens';
import { EncounterError, type Member } from './encounterFormation';

export async function encounterSources(campaignId: string, gameSystem: GameSystem | null, userId: string, rows: Member[]) {
  const ids = (kind: Member['kind']) => rows.filter(row => row.kind === kind).map(row => row.sourceId);
  const [creatures, templates] = await Promise.all([
    prisma.creatureTemplate.findMany({ where: { id: { in: ids('creature') }, AND: [
      { OR: [{ campaignId }, { campaignId: null }] },
      ...(gameSystem ? [{ OR: [{ gameSystem }, { gameSystem: null }] }] : []),
    ] } }),
    prisma.tokenTemplate.findMany({ where: { id: { in: ids('template') }, campaignId, type: 'npc' } }),
  ]);
  const result = new Map<string, ReturnType<typeof tokenData>>();
  for (const source of [...creatures, ...templates]) {
    const data = tokenData(source);
    if (data.imageUrl && (!await canReferenceAsset(data.imageUrl, userId, undefined, campaignId) || !await isTokenPicture(data.imageUrl)))
      throw new EncounterError('A source token picture is unavailable in this campaign.');
    result.set(('source' in source ? 'creature' : 'template') + source.id, data);
  }
  return rows.map(row => {
    const token = result.get(row.kind + row.sourceId);
    if (!token) throw new EncounterError('Choose a creature or NPC template available in this campaign.');
    return token;
  });
}

function tokenData(source: CreatureTemplate | TokenTemplate) {
  const creature = 'source' in source;
  const statBlock = source.statBlock;
  const hpMax = statBlock && typeof statBlock === 'object' && !Array.isArray(statBlock) ? statBlock.hpMax ?? 10 : 10;
  const checked = validateTokenShapes({
    size: source.size, statBlock, hp: creature ? { max: hpMax, current: hpMax, temp: 0 } : source.hp,
    notes: creature ? '' : source.notes ?? '', sightRadius: creature ? 0 : source.sightRadius ?? 0,
    imageUrl: source.imageUrl,
  });
  if (!checked.ok) throw new EncounterError(checked.message);
  const data = checked.value;
  return {
    name: source.name, size: data.size!, imageUrl: normalizeAssetUrl(data.imageUrl, 'tokens') ?? '',
    statBlock: data.statBlock ?? null, hp: data.hp ?? null, notes: data.notes ?? '',
    sightRadius: data.sightRadius ?? 0, showHpBar: !creature && source.showHpBar,
    disposition: source.disposition, displayMode: source.displayMode, creatureTemplateId: creature ? source.id : null,
    layer: 'token' as const, type: 'npc' as const, rotation: 0, conditions: [], metadata: {},
    initiative: null, characterId: null, controlledBy: null, obscured: false,
  };
}
