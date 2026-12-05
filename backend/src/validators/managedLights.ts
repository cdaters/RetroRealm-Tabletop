import { z } from 'zod';
import { LightSourceSchema } from './walls';

export const MAX_BURN_MS = 24 * 60 * 60 * 1000;
const id = z.string().uuid();
const revision = z.number().int().nonnegative();
const name = z.string().trim().min(1).max(80);
const durationMs = z.number().int().min(1000).max(MAX_BURN_MS);
const fuel = z.object({ durationMs, reusable: z.boolean() });
const target = { lightId: id, revision, clockRevision: revision.optional() };

export const ManagedLightCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), light: LightSourceSchema, name, tokenId: id, fuel: fuel.optional() }),
  z.object({ action: z.literal('adopt'), lightId: id, name, tokenId: id.nullable(), fuel: fuel.optional() }),
  z.object({ action: z.literal('edit'), ...target, light: LightSourceSchema, name }),
  z.object({ action: z.literal('attach'), ...target, tokenId: id }),
  z.object({ action: z.literal('drop'), ...target }),
  z.object({ action: z.literal('emit'), ...target, enabled: z.boolean() }),
  z.object({ action: z.literal('ignite'), ...target, mode: z.enum(['independent', 'shared', 'fresh']) }),
  z.object({ action: z.literal('pause'), ...target }),
  z.object({ action: z.literal('resume'), ...target }),
  z.object({ action: z.literal('douse'), ...target }),
  z.object({ action: z.literal('replace'), ...target }),
  z.object({ action: z.literal('refuel'), ...target }),
  z.object({ action: z.literal('remove'), ...target }),
]);

export type ManagedLightCommand = z.infer<typeof ManagedLightCommandSchema>;
