import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { z } from 'zod';
import { createContentRegistry } from '../game-systems/shadowdark/contentRegistry';
import { contentSelectionsSchema } from '../game-systems/shadowdark/contentSchema';
import { shadowdarkCharacterDataSchema } from '../validators/game-systems/shadowdark.schema';

const maxFileBytes = 2 * 1024 * 1024;

function readJson(path: string): unknown {
  const fd = openSync(path, 'r');
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${path}: expected a regular file`);
    const buffer = Buffer.alloc(maxFileBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const bytes = readSync(fd, buffer, size, buffer.length - size, null);
      if (bytes === 0) break;
      size += bytes;
    }
    if (size > maxFileBytes) throw new Error(`${path}: file exceeds 2 MiB`);
    try {
      return JSON.parse(buffer.toString('utf8', 0, size));
    } catch {
      throw new Error(`${path}: invalid JSON`);
    }
  } finally {
    closeSync(fd);
  }
}

const nativeFile = z.looseObject({
  cozyVttVersion: z.literal('1.0'),
  character: z.looseObject({
    gameSystem: z.literal('SHADOWDARK'),
    name: z.string().trim().min(1).max(200),
    data: z.record(z.string(), z.unknown()),
  }),
});

export function runContentCommand(args: readonly string[]) {
  const [command, manifestFile, profile, characterFile, ...ids] = args;
  const validArgs =
    (command === 'validate' && args.length === 2) ||
    (command === 'list' && args.length === 3) ||
    (command === 'status' && args.length === 4) ||
    (command === 'select' && args.length >= 5 && ids.length <= 32);
  if (!validArgs) {
    throw new Error('Usage: shadowdark-content validate MANIFEST | list MANIFEST PROFILE | status MANIFEST PROFILE SHEET | select MANIFEST PROFILE SHEET ID...');
  }

  const registry = createContentRegistry(readJson(manifestFile));
  if (command === 'validate') return { valid: true };
  if (command === 'list') return registry.discover(profile);
  const parsed = nativeFile.safeParse(readJson(characterFile));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`${characterFile}: ${issue.path.join('.') || 'file'}: ${issue.message}`);
  }
  const file = parsed.data;
  const sheet = shadowdarkCharacterDataSchema.safeParse(file.character.data);
  if (!sheet.success) {
    const issue = sheet.error.issues[0];
    throw new Error(`${characterFile}: character.data.${issue.path.join('.')}: ${issue.message}`);
  }
  const snapshots = sheet.data.contentSelections ?? [];
  if (command === 'status') return registry.status(profile, snapshots);

  const selected = contentSelectionsSchema.safeParse([...snapshots, ...registry.select(profile, ids)]);
  if (!selected.success) throw new Error(`Content selections: ${selected.error.issues[0].message}`);
  file.character.data.contentSelections = selected.data;
  return file;
}

if (require.main === module) {
  try {
    process.stdout.write(`${JSON.stringify(runContentCommand(process.argv.slice(2)), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
