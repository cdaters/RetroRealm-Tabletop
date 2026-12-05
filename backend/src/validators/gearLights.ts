import { z } from 'zod';
const id = z.uuid();
const base = { tokenId: id, commandId: id, characterVersion: z.iso.datetime() };
const existing = { ...base, sourceId: id, revision: z.int().nonnegative(), clockRevision: z.int().nonnegative().optional() };
export const gearLightCommand = z.discriminatedUnion('action', [
  z.strictObject({ ...base, action: z.literal('light'), itemId: id, oilItemId: id.optional(), mode: z.enum(['shared', 'independent']) }),
  z.strictObject({ ...existing, action: z.enum(['douse','cover','uncover','drop','pickup','discard','stow']) }),
  z.strictObject({ ...existing, action: z.literal('transfer'), targetTokenId: id }),
  z.strictObject({ ...existing, action: z.literal('relight'), mode: z.enum(['shared','independent']) }),
  z.strictObject({ ...existing, action: z.literal('refuel'), oilItemId: id }),
]);
export type GearLightCommand = z.infer<typeof gearLightCommand>;
