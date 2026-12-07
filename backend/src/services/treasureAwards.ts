import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/database';
import { readLibrary } from '../game-systems/shadowdark/contentLibrary';
import { shadowdarkCharacterDataSchema } from '../validators/game-systems/shadowdark.schema';
import { readJsonObject, toJson } from '../utils/prisma-json';
import { bestEffort, emitCharacterUpdated } from '../websocket/utils';
import { SHEET_LIST_MAX } from '../validators/game-systems/sheetLimits';
import { parcelContents, reviewParcel } from './treasureParcels';

const ids = z.array(z.uuid()).min(1).max(64).refine(v => new Set(v).size === v.length, 'Choose each character once.');
const awardDetails = {
  id: z.uuid(), revision: z.number().int().nonnegative(), recipients: ids, remainderTo: z.uuid().nullable(),
  itemRecipients: z.array(z.uuid().nullable()).max(64), xpOverride: z.number().int().min(0).max(999999).nullable(),
};
export const previewAward = z.strictObject({ action: z.literal('preview-award'), ...awardDetails });
export const confirmAward = z.strictObject({ action: z.literal('award'), ...awardDetails, requestId: z.uuid(), digest: z.string().regex(/^[a-f0-9]{64}$/) });
type Command = z.infer<typeof previewAward> | z.infer<typeof confirmAward>;
export class AwardError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}
type LockedSheet = { id: string; name: string; updatedAt: Date; data: Prisma.JsonValue };
const metals = ['gp', 'sp', 'cp'] as const;

export async function handleTreasureAward(campaignId: string, userId: string, command: Command) {
  const { recipients, itemRecipients, remainderTo, xpOverride } = command;
  if ([...itemRecipients, remainderTo].some(id => id && !recipients.includes(id)))
    throw new AwardError('Assign treasure only to a selected character.', 400);

  const outcome = await prisma.$transaction(async tx => {
    const gm = await tx.$queryRaw<{ id: string }[]>`
      SELECT c.id FROM "Campaign" c JOIN "CampaignMembership" m ON c.id=m."campaignId"
      WHERE c.id=${campaignId} AND c."gameSystem"='SHADOWDARK' AND m."userId"=${userId} AND m.role='GM'
      FOR SHARE OF c,m`;
    if (!gm.length) throw new AwardError('Shadowdark GM awards are unavailable here.', 403);
    if (command.action === 'award') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${campaignId}),hashtext(${command.requestId}))`;
      const previous = await tx.treasureAward.findUnique({ where: { campaignId_requestId: { campaignId, requestId: command.requestId } } });
      if (previous) {
        if (previous.digest !== command.digest) throw new AwardError('This award identifier was already used.');
        return { response: { digest: previous.digest, summary: previous.summary }, updated: [] };
      }
    }
    const [parcel] = await tx.$queryRaw<{ name: string; contents: Prisma.JsonValue }[]>`
      SELECT name,contents FROM "TreasureParcel" WHERE id=${command.id} AND "campaignId"=${campaignId}
      AND revision=${command.revision} FOR SHARE`;
    if (!parcel) throw new AwardError('Reload the changed parcel.');
    const contents = parcelContents.parse(parcel.contents);
    if (itemRecipients.length !== contents.items.length) throw new AwardError('Review each item in the parcel.', 400);
    let registry: Awaited<ReturnType<typeof readLibrary>>['registry'] | undefined;
    if (contents.items.some((item, i) => (item.source || item.magicSource) && itemRecipients[i])) {
      // Policy changes on an installed catalog serialize with a grant. A retry
      // of a committed award above can succeed even after its source is gone.
      await tx.$queryRaw`SELECT id FROM "ShadowdarkLibrary" WHERE id=1 FOR SHARE`;
      registry = (await readLibrary(tx)).registry;
    }
    const magicSources = new Map(registry?.gmMagicItems(campaignId).map(entry => [entry.id, entry]));
    const split = reviewParcel(contents, recipients.length, true, xpOverride);
    // All award requests lock the same sheets in the same order. Existing
    // inventory-backed lights use these same character and membership rows.
    const sheets = await tx.$queryRaw<LockedSheet[]>`
      SELECT ch.id,ch.name,ch."updatedAt",ch.data FROM "Character" ch JOIN "CampaignMembership" m
      ON m."userId"=ch."userId" AND m."campaignId"=ch."campaignId"
      WHERE ch.id IN (${Prisma.join(recipients)}) AND ch."campaignId"=${campaignId}
      AND ch."gameSystem"='SHADOWDARK' AND m.role IN ('GM','PLAYER')
      ORDER BY ch.id FOR UPDATE OF ch FOR SHARE OF m`;
    if (sheets.length !== recipients.length) throw new AwardError('One or more selected sheets are no longer available.');
    const rows = sheets.map(sheet => {
      const parsed = shadowdarkCharacterDataSchema.safeParse(sheet.data);
      if (!parsed.success) throw new AwardError('Review the sheet for ' + sheet.name + ' before awarding treasure.');
      const before = parsed.data;
      const coins = { ...split.each };
      for (const m of metals) if (sheet.id === remainderTo) coins[m] += split.unassigned[m];
      const added = contents.items.flatMap((item, i) => {
        if (itemRecipients[i] !== sheet.id) return [];
        const origin = item.magicSource ? magicSources.get(item.magicSource.id) : undefined;
        if (item.magicSource && (!origin || origin.revision !== item.magicSource.revision))
          throw new AwardError('The magic-item source changed. Review the parcel again.');
        const enhancement = origin?.weaponEnhancement;
        if (enhancement && item.source && (item.source.id !== enhancement.baseId || item.source.revision !== enhancement.baseRevision))
          throw new AwardError('The chosen equipment does not match the catalog weapon.');
        const base = enhancement ? { id: enhancement.baseId, revision: enhancement.baseRevision } : item.source;
        const equipment = base && registry?.browserChoice(campaignId, base.id, base.revision);
        if (base && equipment?.definition.category !== 'equipment')
          throw new AwardError('An equipment source is unavailable. Review the parcel again.');
        const profile = equipment?.definition.category === 'equipment' ? equipment.definition.weapon : undefined;
        if (enhancement && !profile) throw new AwardError('The approved base equipment needs a weapon profile.');
        const provenance = origin && { id: origin.id, revision: origin.revision, source: origin.source,
          packVersion: origin.packVersion, attribution: origin.attribution, sourceVersion: origin.sourceVersion, page: origin.page,
          ...(origin.wornAbility && { wornAbility: origin.wornAbility }),
          ...(enhancement && { weaponEnhancement: { ...enhancement, profile } }) };
        return [{ name: item.name, notes: item.notes, quantity: item.count, provenance, separateCopies: item.kind === 'magic-item',
          policy: item.magic, properties: item.gmProperties ?? '',
          ...(equipment?.definition.category === 'equipment' ? { equipment, slots: equipment.definition.slots, equipped: false } : {}) }];
      });
      const balances = { gp: 0, sp: 0, cp: 0 };
      for (const m of metals) balances[m] = (before.coins?.[m] ?? 0) + coins[m];
      const xp = (before.xp ?? 0) + (split.xpEach ?? 0);
      // Preserve older, unrecognized fields on the sheet and existing inventory
      // rows. The schema validates the result without rewriting those records.
      const original = readJsonObject(sheet.data)!;
      const inventory = Array.isArray(original.inventory) ? original.inventory : [];
      // A parcel count can be much larger than a sheet. Check capacity before
      // expanding the grant or generating any physical inventory identities.
      const newRows = added.reduce((count, item) => count + (item.separateCopies ? item.quantity : 1), 0);
      if (newRows + inventory.length > SHEET_LIST_MAX)
        throw new AwardError('This award would exceed the inventory limit for ' + sheet.name + '.');
      const bindings: Prisma.AwardedMagicItemCreateManyInput[] = [];
      const granted = added.flatMap(({ separateCopies, policy, properties, provenance, ...item }) => Array.from(
        { length: separateCopies ? item.quantity : 1 },
        () => {
          const itemId = randomUUID();
          if (policy) bindings.push({ ...policy, campaignId, characterId: sheet.id, itemId,
            publicName: item.name, properties, remaining: policy.maxCharges, ...(provenance && { provenance: toJson(provenance) }) });
          return { ...item, quantity: separateCopies ? 1 : item.quantity, itemId,
            ...((policy?.requiresEquipped || policy?.armorModifier) && { equipped: false }) };
        },
      ));
      const changed = added.length > 0 || metals.some(m => coins[m] > 0) || !!split.xpEach;
      const next = { ...original, ...(metals.some(m => coins[m] > 0) && { coins: balances }),
        ...(split.xpEach && { xp }), ...(added.length && { inventory: [...inventory, ...granted] }) };
      if (!shadowdarkCharacterDataSchema.safeParse(next).success) throw new AwardError('This award would exceed the sheet limits for ' + sheet.name + '.');
      return { sheet, next, changed, bindings, sources: added.map(item => item.provenance ?? item.equipment ?? null), share: { id: sheet.id, name: sheet.name, coins, xp: split.xpEach, items: added.map(a => ({
        name: a.name, quantity: a.quantity, ...(a.equipment && { source: a.equipment.definition.id, revision: a.equipment.definition.revision }),
      })) } };
    });
    if (!rows.some(row => row.changed)) throw new AwardError('Select a coin, item, or XP award before confirming.', 400);
    const summary = { parcel: parcel.name, shares: rows.map(row => row.share),
      remainder: remainderTo ? { gp: 0, sp: 0, cp: 0 } : split.unassigned };
    const digest = createHash('sha256').update(JSON.stringify([campaignId, command.id, command.revision,
      rows.map(row => [row.sheet.id, row.sheet.updatedAt, row.sources]), summary, itemRecipients, remainderTo])).digest('hex');
    if (command.action === 'preview-award') return { response: { digest, summary }, updated: [] };
    if (digest !== command.digest) throw new AwardError('A sheet or award changed. Review all shares again.');
    const updated = [];
    for (const { sheet, next, changed } of rows) {
      if (changed) updated.push(await tx.character.update({ where: { id: sheet.id }, data: { data: toJson(next),
        updatedAt: new Date(Math.max(Date.now(), sheet.updatedAt.getTime() + 1)) } }));
    }
    const bindings = rows.flatMap(row => row.bindings);
    if (bindings.length) await tx.awardedMagicItem.createMany({ data: bindings });
    await tx.treasureAward.create({ data: { campaignId, requestId: command.requestId, digest, summary } });
    return { response: { digest, summary }, updated };
  });
  for (const sheet of outcome.updated) {
    await bestEffort('treasure sheet refresh', () => emitCharacterUpdated(campaignId, sheet, { characterId: sheet.id, userId, tokensChanged: false }));
  }
  return outcome.response;
}
