import { z } from 'zod';

const uuid = z.string().uuid();
const document = z.object({ id: uuid, heading: z.string().trim().max(160) }).strict();
const text = z.string().trim().max(12_000);
export const keyedRoom = z.object({
  encounterGroupId: uuid.nullable().optional(),
  number: z.number().int().min(1).max(999),
  title: z.string().trim().min(1).max(100),
  x: z.number().min(0),
  y: z.number().min(0),
  details: z.object({
    description: text,
    readAloud: text,
    notes: text,
    hazards: text,
    traps: text,
    secrets: text,
    encounters: text,
    treasure: text,
    status: z.enum(['prepared', 'visited', 'completed']),
    document: document.nullable(),
    artworkId: uuid.nullable(),
    relatedIds: z.array(uuid).max(20),
  }).strict(),
}).strict();

export const discovery = z.strictObject({ title: z.string().trim().min(1).max(100), text: z.string().trim().min(1).max(12000) });

export const discoveryAudience = z.union([
  z.literal('campaign'),
  z.array(z.uuid()).max(100).refine(ids => new Set(ids).size === ids.length),
]);
export const imageDigest = z.string().regex(/^[a-f0-9]{64}$/);
export const reviewedDiscovery = discovery.extend({
  audience: discoveryAudience,
  display: z.string().nullable(),
  grant: z.uuid(),
  artwork: z.strictObject({ assetId: uuid, digest: imageDigest, gmId: uuid }).nullable(),
});
export const discoveryDraft = discovery.extend({ artworkDigest: imageDigest.optional() });

// Archives carry the reviewed words and a picture fingerprint. Account IDs,
// display credentials and live grants never move to the receiving campaign.
export function portableDiscovery(value: unknown) {
  if (value == null) return null;
  const stored = reviewedDiscovery.safeParse(value);
  if (!stored.success) return discoveryDraft.parse(value);
  const { title, text, artwork } = stored.data;
  return { title, text, ...(artwork && { artworkDigest: artwork.digest }) };
}
