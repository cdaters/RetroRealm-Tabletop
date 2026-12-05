import { equipmentSnapshots, inventoryChoiceError } from './inventoryChoices';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Request, Response } from 'express';
import logger from '../../utils/logger';
import { readLibrary } from './contentLibrary';
import { contentSelectionsSchema, definitionId } from './contentSchema';

async function browserRegistry() {
  try {
    return (await readLibrary()).registry;
  } catch (error) {
    logger.warn('Shadowdark browser content manifest could not be loaded', { reason: error instanceof Error ? error.name : 'Unknown' });
    return null;
  }
}

const querySchema = z.object({
  q: z.string().trim().max(120).optional(),
  category: z.enum(['ancestry', 'class', 'casting-profile', 'resource', 'equipment', 'background', 'alignment', 'deity', 'language', 'patron', 'spell']).optional(),
});
const choiceSchema = z.array(z.strictObject({
  id: definitionId,
  revision: z.number().int().min(1).max(999_999),
})).min(1).max(32);
const snapshots = (sheet: unknown) => {
  const raw = (sheet as { contentSelections?: unknown } | null)?.contentSelections;
  const result = contentSelectionsSchema.safeParse(raw);
  return result.success ? result.data : [];
};

export async function sendBrowserContent(req: Request, res: Response, profile: string, storedSheet: unknown) {
  const query = querySchema.safeParse(req.query);
  if (!query.success) return res.status(400).json({ message: 'Invalid content search' });
  const registry = await browserRegistry();
  if (!registry) return res.status(503).json({ message: 'The Shadowdark catalog is temporarily unavailable.' });
  return res.json({
    ...registry.browserSearch(profile, query.data.q?.toLowerCase() ?? '', query.data.category),
    status: registry.browserStatus(profile, snapshots(storedSheet)),
  });
}

/**
 * Browser selections are commands within the sheet save. The regular sheet
 * validator discards this transient field. Existing/imported snapshots are
 * descriptive data and do not grant access to the server's registry.
 */
export async function applyBrowserContent(profile: string, sent: unknown, parsed: unknown, previous?: unknown, template = false) {
  const rawChoices = (sent as { contentChoices?: unknown } | null)?.contentChoices;
  const rawItems = (sent as { inventoryChoices?: unknown } | null)?.inventoryChoices;
  const itemSnapshots = template ? equipmentSnapshots(parsed) : [];
  const oldItems = template ? equipmentSnapshots(previous) : [];
  const newItems = itemSnapshots.filter(item => !oldItems.some(old => isDeepStrictEqual(item, old)));
  let selected = snapshots(parsed);
  if (rawItems === undefined && !newItems.length && rawChoices === undefined && (!template || !selected.length)) return { data: parsed };
  if (template && !newItems.length && rawItems === undefined && rawChoices === undefined && selected.every(value => snapshots(previous).some(old => isDeepStrictEqual(old, value)))) {
    return { data: parsed };
  }
  const registry = await browserRegistry();
  if (!registry) return { error: 'The Shadowdark catalog is temporarily unavailable. Try again before adding content.' };

  if (rawItems !== undefined) {
    const error = inventoryChoiceError(registry, profile, parsed, rawItems);
    if (error) return { error };
  }
  if (template && newItems.some(item => registry.isLocalPrivatePack(item.packId))) {
    return { error: 'A private equipment snapshot cannot be added to a shared template.' };
  }
  if (rawChoices !== undefined) {
    const parsedChoices = choiceSchema.safeParse(rawChoices);
    if (!parsedChoices.success || new Set(parsedChoices.data.map(item => item.id)).size !== parsedChoices.data.length) {
      return { error: 'Invalid Shadowdark content choices.' };
    }
    for (const { id, revision } of parsedChoices.data) {
      const choice = registry.browserChoice(profile, id, revision);
      if (!choice || !selected.some(snapshot => isDeepStrictEqual(snapshot, choice))) return { error: 'A selected definition is unavailable or has changed. Reopen the field search and choose again.' };
      // The draft already holds a preview. Replace it with the server's record.
      selected = [...selected.filter(snapshot => snapshot.definition.id !== id), choice];
    }
  }

  if (template) {
    const old = snapshots(previous);
    if (selected.some(snapshot => registry.isLocalPrivatePack(snapshot.packId) && !old.some(value => isDeepStrictEqual(value, snapshot)))) {
      return { error: 'A private source cannot be added to a shared template. Remove its content snapshot before publishing.' };
    }
  }
  if (rawChoices === undefined) return { data: parsed };
  const result = contentSelectionsSchema.safeParse(selected);
  if (!result.success) return { error: 'A character or template can record at most 32 different content selections.' };
  return { data: { ...(parsed as object), contentSelections: result.data } };
}
