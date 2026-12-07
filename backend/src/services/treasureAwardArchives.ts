import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ArchiveRefusedError } from '../utils/archive';
import { definitionId } from '../game-systems/shadowdark/contentSchema';
import { parcelContents } from './treasureParcels';

export const MAX_ARCHIVED_AWARDS = 10000;
const share = z.strictObject({
  id: z.uuid(), name: z.string().min(1).max(200), coins: parcelContents.shape.coins,
  xp: z.int().min(0).max(999999).nullable(),
  items: z.array(z.strictObject({ name: z.string().min(1).max(160), quantity: z.int().min(1).max(999999),
    source: definitionId.optional(), revision: z.int().positive().optional() })).max(64),
});
const receipt = z.strictObject({
  requestId: z.uuid(), digest: z.string().regex(/^[a-f0-9]{64}$/), createdAt: z.iso.datetime(),
  summary: z.strictObject({ parcel: z.string().min(1).max(160), shares: z.array(share).min(1).max(64),
    remainder: parcelContents.shape.coins }),
});
export const awardArchive = z.strictObject({ version: z.literal(1), receipts: z.array(receipt).max(MAX_ARCHIVED_AWARDS) })
  .refine(file => new Set(file.receipts.map(r => r.requestId)).size === file.receipts.length, 'Repeated award request.');
type Receipt = z.infer<typeof receipt>;

// Receipts keep a historical payee, even if their sheet was later deleted.
// Use campaign-local aliases. Importing the history never assigns a character.
export function remapAwardPayees(receipts: Receipt[], identities = new Map<string,string>()) {
  return receipts.map(row => ({ ...row, summary: { ...row.summary, shares: row.summary.shares.map(s => {
    const id = identities.get(s.id) ?? randomUUID();
    identities.set(s.id, id);
    return { ...s, id };
  }) } }));
}

export function exportAwards(rows: { requestId: string; digest: string; createdAt: Date; summary: unknown }[], identities?: Map<string,string>) {
  const file = awardArchive.safeParse({ version: 1, receipts: rows.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })) });
  if (!file.success) throw new ArchiveRefusedError('The treasure award history cannot be represented in this archive.');
  return { version: 1, receipts: remapAwardPayees(file.data.receipts, identities) };
}
