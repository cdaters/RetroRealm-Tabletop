import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { readJsonObject } from '../utils/prisma-json';

export function readMaster(settings: Prisma.JsonValue) {
  const parsed = z.object({ volume: z.number().min(0).max(1), revision: z.string().uuid() })
    .safeParse(readJsonObject(settings)?.atmosphereMaster);
  return parsed.success ? parsed.data : { volume: 1, revision: null };
}
