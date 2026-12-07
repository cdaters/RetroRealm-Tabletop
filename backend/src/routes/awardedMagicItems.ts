import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { readJsonObject, toJson } from '../utils/prisma-json';
import { shadowdarkCharacterDataSchema } from '../validators/game-systems/shadowdark.schema';
import { bestEffort, emitCharacterUpdated } from '../websocket/utils';

const command = z.strictObject({
  itemId: z.uuid(), revision: z.int().nonnegative(),
  action: z.enum(['identify', 'activate', 'recharge', 'equip', 'unequip', 'transfer', 'drop', 'pickup']),
  recipient: z.uuid().optional(), locationId: z.uuid().optional(),
}).refine(c => (c.action === 'transfer') === !!c.recipient, 'Choose a recipient only for a transfer.')
  .refine(c => (c.action === 'drop') === !!c.locationId, 'Choose a keyed room for a drop.');

class MagicItemError extends Error {}
type Sheet = { id: string; data: Prisma.JsonValue; updatedAt: Date };

function readInventory(sheet: Sheet) {
  const original = readJsonObject(sheet.data);
  const parsed = shadowdarkCharacterDataSchema.safeParse(original);
  if (!original || !parsed.success) throw new MagicItemError('Review the character sheet before using this item.');
  // Preserve unrecognized legacy fields on every row that passes validation.
  return { original, inventory: (original.inventory ?? []) as Record<string, unknown>[] };
}

async function saveInventory(tx: Prisma.TransactionClient, sheet: Sheet, data: Record<string, unknown>, rows: Record<string, unknown>[]) {
  const next = { ...data, inventory: rows };
  if (!shadowdarkCharacterDataSchema.safeParse(next).success) throw new MagicItemError('The resulting inventory exceeds the sheet limits.');
  return tx.character.update({ where: { id: sheet.id }, data: { data: toJson(next),
    updatedAt: new Date(Math.max(Date.now(), sheet.updatedAt.getTime() + 1)) } });
}

export async function listAwardedMagicItems(req: AuthenticatedRequest, res: Response) {
  const { campaignId, characterId } = req.params;
  const items = await prisma.awardedMagicItem.findMany({ where: { campaignId, characterId,
    campaign: { gameSystem: 'SHADOWDARK', memberships: { some: { role: 'GM', userId: req.session.userId! } } },
    character: { campaignId, gameSystem: 'SHADOWDARK', user: { campaignMemberships: { some: { campaignId, role: { in: ['PLAYER','GM'] } } } } },
  }, orderBy: [{ publicName: 'asc' }, { itemId: 'asc' }] });
  return res.set('Cache-Control', 'private, no-store').json({ items });
}

export async function listDroppedMagicItems(req: AuthenticatedRequest, res: Response) {
  const campaignId = req.params.campaignId;
  const query = z.strictObject({ room: z.union([z.uuid(), z.literal('unlinked')]), after: z.uuid().optional() }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ message: 'Choose a keyed room or unlinked items.' });
  const items = await prisma.awardedMagicItem.findMany({
    where: { campaignId, characterId: null, locationId: query.data.room === 'unlinked' ? null : query.data.room,
      campaign: { gameSystem: 'SHADOWDARK', memberships: { some: { userId: req.session.userId!, role: 'GM' } } },
      ...(query.data.after && { itemId: { gt: query.data.after } }) },
    select: { itemId: true, revision: true, publicName: true, identifiedName: true, identified: true, remaining: true },
    orderBy: { itemId: 'asc' }, take: 51,
  });
  return res.set('Cache-Control', 'private, no-store').json({ items: items.slice(0, 50), more: items.length > 50 });
}

export async function useAwardedMagicItem(req: AuthenticatedRequest, res: Response) {
  const { campaignId, characterId } = req.params;
  const parsed = command.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0].message });
  const c = parsed.data;
  if (c.recipient === characterId) return res.status(400).json({ message: 'Choose another character.' });
  try {
    const updated = await prisma.$transaction(async tx => {
      const gm = await tx.$queryRaw<{ id: string }[]>`
        SELECT c.id FROM "Campaign" c JOIN "CampaignMembership" m ON c.id=m."campaignId"
        WHERE c.id=${campaignId} AND c."gameSystem"='SHADOWDARK' AND m.role='GM'
        AND m."userId"=${req.session.userId!} FOR SHARE OF c,m`;
      if (!gm.length) throw new MagicItemError('This item is unavailable.');
      const ids = c.recipient ? [characterId, c.recipient] : [characterId];
      const sheets = await tx.$queryRaw<Sheet[]>`
        SELECT ch.id,ch.data,ch."updatedAt" FROM "Character" ch JOIN "CampaignMembership" m
        ON ch."campaignId"=m."campaignId" AND ch."userId"=m."userId"
        WHERE ch.id IN (${Prisma.join(ids)}) AND ch."campaignId"=${campaignId}
        AND ch."gameSystem"='SHADOWDARK' AND m.role IN ('GM','PLAYER')
        ORDER BY ch.id FOR UPDATE OF ch FOR SHARE OF m`;
      // Two GMs can pick up the same dropped item for different sheets. Lock
      // the physical record after the ordered character locks in every path.
      await tx.$queryRaw`SELECT "itemId" FROM "AwardedMagicItem"
        WHERE "itemId"=${c.itemId} AND "campaignId"=${campaignId} FOR UPDATE`;
      const item = await tx.awardedMagicItem.findFirst({ where: { itemId: c.itemId,
        characterId: c.action === 'pickup' ? null : characterId, campaignId, revision: c.revision } });
      if (!item || sheets.length !== ids.length) throw new MagicItemError('The item or its holder changed. Reopen the record.');
      const holder = sheets.find(sheet => sheet.id === characterId)!;
      const { original, inventory } = readInventory(holder);
      if (c.action === 'pickup') {
        const dropped = readJsonObject(item.droppedInventory);
        if (!dropped || dropped.itemId !== c.itemId || dropped.quantity !== 1)
          throw new MagicItemError('The dropped inventory record is unavailable.');
        const updated = await saveInventory(tx, holder, original, [...inventory, { ...dropped, equipped: false }]);
        await tx.awardedMagicItem.update({ where: { itemId: c.itemId }, data: {
          characterId, locationId: null, droppedInventory: Prisma.DbNull, revision: { increment: 1 },
        } });
        return [updated];
      }
      const index = inventory.findIndex(row => row.itemId === item.itemId);
      const row = inventory[index];
      if (!row || row.quantity !== 1) throw new MagicItemError('The physical item is missing from this sheet.');
      const changes: Prisma.AwardedMagicItemUncheckedUpdateInput = { revision: { increment: 1 } };
      const writes = [];
      switch (c.action) {
        case 'identify':
          if (item.identified) throw new MagicItemError('This item is already identified.');
          changes.identified = true;
          inventory[index] = { ...row, name: item.identifiedName, notes: [row.notes, item.properties].filter(Boolean).join('\n\n') };
          break;
        case 'equip':
        case 'unequip':
          inventory[index] = { ...row, equipped: c.action === 'equip' };
          break;
        case 'recharge':
          if (!item.recharge || item.maxCharges === null || item.remaining === item.maxCharges)
            throw new MagicItemError('This item cannot currently be recharged.');
          changes.remaining = item.maxCharges;
          break;
        case 'activate':
          if (item.requiresEquipped && !row.equipped) throw new MagicItemError('Equip this item before activation.');
          if (item.remaining === 0) throw new MagicItemError('This item has no charges left.');
          if (item.remaining !== null) changes.remaining = item.remaining - 1;
          if (item.consumable) inventory.splice(index, 1);
          break;
        case 'drop': {
          const room = await tx.$queryRaw<{ id: string }[]>`
            SELECT l.id FROM "MapLocation" l JOIN "Map" m ON m.id=l."mapId"
            WHERE l.id=${c.locationId!} AND m."campaignId"=${campaignId} FOR SHARE OF l,m`;
          if (!room.length) throw new MagicItemError('Choose a room in this campaign.');
          inventory.splice(index, 1);
          changes.characterId = null;
          changes.locationId = c.locationId;
          changes.droppedInventory = toJson({ ...row, equipped: false });
          break;
        }
        case 'transfer': {
          const recipient = sheets.find(sheet => sheet.id === c.recipient)!;
          const target = readInventory(recipient);
          inventory.splice(index, 1);
          writes.push(await saveInventory(tx, recipient, target.original, [...target.inventory, { ...row, equipped: false }]));
          changes.characterId = recipient.id;
          break;
        }
      }
      if (item.consumable && c.action === 'activate') await tx.awardedMagicItem.delete({ where: { itemId: item.itemId } });
      else await tx.awardedMagicItem.update({ where: { itemId: item.itemId }, data: changes });
      if (c.action !== 'recharge' && (c.action !== 'activate' || item.consumable))
        writes.push(await saveInventory(tx, holder, original, inventory));
      return writes;
    });
    for (const sheet of updated)
      await bestEffort('magic item sheet refresh', () => emitCharacterUpdated(campaignId, sheet, {
        characterId: sheet.id, userId: req.session.userId!, tokensChanged: false,
      }));
    return res.set('Cache-Control', 'private, no-store').sendStatus(204);
  } catch (error) {
    if (error instanceof MagicItemError) return res.status(409).json({ message: error.message });
    throw error;
  }
}
