import { z } from 'zod';

export const maxSoundCues = 32;
export const cueDefinition = z.strictObject({
  cueKey: z.uuid(), assetId: z.uuid(), name: z.string().trim().min(1).max(80),
  category: z.string().trim().max(40), tags: z.array(z.string().trim().min(1).max(30)).max(8),
  favorite: z.boolean(), volume: z.number().min(0).max(1), windowSeconds: z.int().min(1).max(600),
});
export const cueCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), definition: cueDefinition, revision: z.uuid().nullable() }),
  z.strictObject({ action: z.enum(['play','stop','remove']), cueKey: z.uuid(), revision: z.uuid() }),
]);
