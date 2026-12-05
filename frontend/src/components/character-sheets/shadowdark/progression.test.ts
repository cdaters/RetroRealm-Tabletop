import { describe, expect, it } from 'vitest';
import type { ShadowdarkCharacterData as Sheet } from '@/types/game-systems/shadowdark';
import { proposeLevel } from './progression';

describe('level review', () => {
  const start: Sheet = {
    characterName: 'Reed',
    level: 0,
    xp: 0,
    stats: { con: 14 },
    hp: { maximum: 1, current: 1 },
  };
  it('replaces level-zero HP and applies later dice exactly once through level ten', () => {
    let sheet = { ...start };
    for (let level = 1; level <= 10; level++) {
      const patch = proposeLevel(sheet, [3], 6, true, true);
      expect(patch?.level).toBe(level);
      expect(patch?.hp?.maximum).toBe(3 * level + 2);
      sheet = { ...sheet, ...patch };
    }
    expect(sheet.hpRecords).toHaveLength(10);
    expect(proposeLevel(sheet, [3], 6, true, true)).toBeUndefined();
  });
  it('requires sufficient XP for a regular advance, preserves wounds and detects a recorded die', () => {
    const sheet: Sheet = {
      ...start,
      level: 2,
      xp: 19,
      hp: { current: 4, maximum: 7 },
      ancestry: 'Reedkin',
      characterClass: 'Warden',
      contentSelections: [
        {
          schemaVersion: 1, packId: 'demo',
          packVersion: 1,
          source: 'Demo',
          attribution: 'Synthetic',
          definition: {
            id: 'demo:ancestry:reed',
            revision: 1,
            name: 'Reedkin',
            category: 'ancestry',
            hitDieAdvantage: true,
          },
        },
        {
          schemaVersion: 1, packId: 'demo',
          packVersion: 1,
          source: 'Demo',
          attribution: 'Synthetic',
          definition: {
            id: 'demo:class:warden',
            revision: 1,
            name: 'Warden',
            category: 'class',
            hitDie: 'd6',
          },
        },
      ],
    };
    expect(proposeLevel(sheet, [2, 5], 6, false, false)).toBeUndefined();
    const patch = proposeLevel({ ...sheet, xp: 21 }, [2, 5], 6, false, false);
    expect(patch).toMatchObject({
      level: 3,
      xp: 0,
      hp: { maximum: 12, current: 9 },
      advancement: [{ level: 3, previousXp: 21, override: false }],
    });
    expect(
      proposeLevel({ ...sheet, xp: 20, hpRecords: patch?.hpRecords }, [2, 5], 6, false, false),
    ).toBeUndefined();
  });
});
