import { z } from 'zod';
import { soundPosition } from '../services/positionalSound';

export const MAX_MAP_EMITTERS = 4;
export const soundEmitterDefinition = soundPosition.extend({
  sourceKey: z.uuid(), name: z.string().trim().min(1).max(100), assetId: z.uuid(),
  volume: z.number().min(0).max(1), loop: z.boolean(), windowSeconds: z.int().min(1).max(600),
});
