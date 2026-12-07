import { z } from 'zod';
import { definitionId, magicPolicySchema } from '../game-systems/shadowdark/contentSchema';

const count = z.number().int().min(0).max(999999);
const label = z.string().trim().min(1).max(160);
const note = z.string().trim().max(4000);
export const parcelContents = z.strictObject({
  notes: note,
  coins: z.strictObject({ gp: count, sp: count, cp: count }),
  items: z.array(z.strictObject({
    kind: z.enum(['valuable', 'equipment', 'magic-item', 'other']),
    name: label, count: count.min(1), notes: note,
    gmProperties: note.optional(),
    magic: magicPolicySchema.optional(),
    magicSource: z.strictObject({ id: definitionId, revision: z.int().positive() }).optional(),
    source: z.strictObject({ id: definitionId, revision: z.number().int().positive() }).optional(),
  }).refine(item => (item.gmProperties === undefined && !item.magic && !item.magicSource) || item.kind === 'magic-item',
    { path: ['gmProperties'], message: 'Private magical properties belong to magic items.' }).refine(item => !item.magicSource || item.magic, 'A sourced magic item needs a tracking policy.')).max(64),
  quality: z.enum(['poor', 'normal', 'fabulous', 'legendary']).nullable(),
});
export const parcelDraft = z.strictObject({
  name: label, locationId: z.uuid().nullable(), encounterId: z.uuid().nullable(), contents: parcelContents,
});
export type ParcelContents = z.infer<typeof parcelContents>;

// Shadowdark RPG pp. 34 and 117. Split the physical coins by denomination.
// Each participating PC earns the full XP for the find regardless of who carries it.
export function reviewParcel(contents: ParcelContents, recipients: number, shadowdark: boolean, xpOverride: number | null) {
  const { coins } = contents;
  const each = { gp: Math.floor(coins.gp / recipients), sp: Math.floor(coins.sp / recipients), cp: Math.floor(coins.cp / recipients) };
  const unassigned = { gp: coins.gp % recipients, sp: coins.sp % recipients, cp: coins.cp % recipients };
  const xp = { poor: 0, normal: 1, fabulous: 3, legendary: 10 };
  return {
    recipients, each, unassigned, items: contents.items,
    copperValue: shadowdark ? coins.gp * 100 + coins.sp * 10 + coins.cp : null,
    xpEach: shadowdark ? xpOverride ?? (contents.quality ? xp[contents.quality] : null) : null,
  };
}
