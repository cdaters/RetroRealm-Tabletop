import { Router, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { toJson } from '../utils/prisma-json';
import { campaignGM } from '../middleware/compose';
import { resolveRandomTable, TableError, tableRoll, validateRandomTables } from '../services/randomTables';
import { collectionCommand, reviewTableCollection } from '../services/tableCollections';

const router = Router();
const empty = { version: 1, tables: [] } as const;
const edit = z.object({ revision: z.number().int().min(0).max(2147483646), document: z.unknown() }).strict();

router.get('/:campaignId/random-tables', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const library = await prisma.campaignRandomTables.findUnique({ where: { campaignId: req.params.campaignId } });
  res.set('Cache-Control', 'private, no-store').json({ revision: library?.revision ?? 0, document: library?.document ?? empty });
});

router.put('/:campaignId/random-tables', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = edit.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: 'A library revision and table file are required.' }); return; }
  const { revision } = parsed.data;
  const campaignId = req.params.campaignId;
  try {
    const document = validateRandomTables(parsed.data.document);
    const saved = revision === 0
      ? await prisma.campaignRandomTables.createMany({ data: { campaignId, document: toJson(document) }, skipDuplicates: true })
      : await prisma.campaignRandomTables.updateMany({ where: { campaignId, revision }, data: { revision: { increment: 1 }, document: toJson(document) } });
    if (!saved.count) { res.status(409).json({ message: 'The tables changed. Reload them before saving again.' }); return; }
    res.json({ revision: revision + 1, document });
  } catch (error) {
    if (!(error instanceof TableError)) throw error;
    res.status(400).json({ message: error.message });
  }
});

router.post('/:campaignId/random-tables/collection', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const cmd = collectionCommand.safeParse(req.body);
  if (!cmd.success) return res.status(400).json({ message: 'Review the collection format, metadata and selected tables.' });
  const campaignId = req.params.campaignId;
  const library = await prisma.campaignRandomTables.findUnique({ where: { campaignId } });
  try {
    const result = reviewTableCollection(campaignId, library?.revision ?? 0,
      validateRandomTables(library?.document ?? empty), cmd.data);
    return res.set('Cache-Control', 'private, no-store').json(result);
  } catch (error) {
    if (!(error instanceof TableError)) throw error;
    return res.status(400).json({ message: error.message });
  }
});

router.post('/:campaignId/random-tables/roll', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = tableRoll.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: 'Choose a table and enter valid dice.' }); return; }
  const { revision, tableId, faces } = parsed.data;
  const saved = await prisma.campaignRandomTables.findUnique({ where: { campaignId: req.params.campaignId } });
  if (!saved || saved.revision !== revision) { res.status(409).json({ message: 'Reload the table before rolling.' }); return; }
  try {
    res.set('Cache-Control', 'private, no-store').json(resolveRandomTable(validateRandomTables(saved.document), tableId, faces));
  } catch (error) {
    if (!(error instanceof TableError)) throw error;
    res.status(400).json({ message: error.message });
  }
});

export default router;
