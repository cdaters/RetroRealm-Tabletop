import { z } from 'zod';
import { createHash } from 'node:crypto';

export const collectionMetadata = z.strictObject({
  title: z.string().trim().min(1).max(100), version: z.int().min(1).max(999999),
  author: z.string().trim().max(120), attribution: z.string().trim().max(1000),
});

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
