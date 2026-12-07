import { z } from 'zod';
import { digest } from './collectionFormat';
import { CollectionError } from './roomCollectionDocuments';

export const collectionChoices = z.array(z.strictObject({
  comparison: z.string().regex(/^[a-f0-9]{64}$/),
  use: z.enum(['local', 'incoming']),
})).max(140);

type Choice = z.infer<typeof collectionChoices>[number];

export interface ResourceReview {
  kind: string;
  title: string;
  status: 'new' | 'installed' | 'conflict';
  dependency?: boolean;
  comparison?: string;
  changes?: { field: string; local: unknown; incoming: unknown }[];
  use?: Choice['use'];
  allowIncoming?: boolean;
}

// Bind a decision to the specific map, file, row and both compared values.
// A second preview may carry forward only choices the GM actually reviewed.
export function reviewCollectionChanges(file: string, mapId: string, choices: Choice[]) {
  const pending = new Map(choices.map(choice => [choice.comparison, choice.use]));
  if (pending.size !== choices.length) throw new CollectionError('Choose each resource once.');
  return {
    compare(row: ResourceReview, id: string, revision: number, local: Record<string, unknown>,
      incoming: Record<string, unknown>, allowIncoming = true) {
      const changes = Object.keys(incoming).filter(key => JSON.stringify(local[key]) !== JSON.stringify(incoming[key]))
        .map(field => ({ field, local: local[field], incoming: incoming[field] }));
      const comparison = digest(JSON.stringify([file, mapId, row.kind, id, revision, changes, allowIncoming]));
      const use = pending.get(comparison);
      if (use === 'incoming' && !allowIncoming) throw new CollectionError('This resource cannot be replaced in this selection.', 409);
      Object.assign(row, { changes, comparison, allowIncoming, ...(use && { use }) });
      pending.delete(comparison);
      return use;
    },
    finish() {
      if (pending.size) throw new CollectionError('The compared selection changed. Review the collection again.', 409);
    },
  };
}
