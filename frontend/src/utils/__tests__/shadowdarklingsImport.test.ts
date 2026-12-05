import { expect, it } from 'vitest';
import { validateImportedCharacter } from '../character-export';
it('previews an external export, preserves unmapped values and keeps the native format authoritative', () => {
  const input = {
    name: 'Window Keeper',
    stats: { CON: 11 },
    rolledStats: { CON: 11 },
    levels: [],
    gear: [{ name: 'Rope', quantity: 1 }],
    creationMethod: 'physical',
    maxHitPoints: 3,
    XP: 4,
    level: 1,
    unmapped: { example: 42 },
  };
  const result = validateImportedCharacter(input);
  expect(result.notice).toContain('unmapped');
  const data = result.character?.data;
  expect(data).toMatchObject({
    xp: 4,
    stats: { con: 11 },
    hp: { maximum: 3 },
    inventory: [{ name: 'Rope', quantity: 1 }],
    externalImport: { adapter: 'shadowdarklings-v1', original: JSON.stringify(input) },
  });
  expect(
    validateImportedCharacter({ cozyVttVersion: '1.0', character: result.character }).character?.data,
  ).toEqual(data);
  expect(validateImportedCharacter({ ...input, cozyVttVersion: 'future' }).valid).toBe(false);
  expect(validateImportedCharacter({ ...input, notes: 'x'.repeat(65536) }).valid).toBe(false);
});
