import type { ShadowdarkCharacterData as Sheet, ShadowdarkHpRecord } from '@/types/game-systems/shadowdark';
import {
  shadowdarkLevelHp,
  shadowdarkModifier,
  shadowdarkTitle,
  shadowdarkXpThreshold,
} from '@/utils/rules/shadowdark';

export function recordedIdentity(sheet: Sheet) {
  const definitions = sheet.contentSelections?.map((s) => s.definition) ?? [];
  const ancestry = definitions.find((d) => d.category === 'ancestry' && d.name === sheet.ancestry);
  const cls = definitions.find((d) => d.category === 'class' && d.name === sheet.characterClass);
  return {
    ancestry: ancestry?.category === 'ancestry' ? ancestry : undefined,
    characterClass: cls?.category === 'class' ? cls : undefined,
  };
}

// Core pp. 14–16 and 39. A level-up spends the total XP and adds one hit
// die after level one. Preserve wounds on the existing sheet; a newly built
// character begins at full HP. The same proposal is reviewed in both flows.
export function proposeLevel(
  sheet: Sheet,
  rolls: number[],
  die: ShadowdarkHpRecord['die'],
  creation: boolean,
  override: boolean,
) {
  const from = sheet.level,
    prior = sheet.hp?.maximum;
  if (from === undefined || from < 0 || from >= 10 || !Number.isInteger(from)) return;
  const level = from + 1;
  if (sheet.hpRecords?.some((r) => r.level === level)) return;
  const { ancestry, characterClass } = recordedIdentity(sheet);
  const threshold = shadowdarkXpThreshold(from);
  if (!creation && !override && threshold && (sheet.xp ?? 0) < threshold) return;
  if (!override && (!characterClass || !ancestry)) return;
  if (level > 1 && prior === undefined) return;
  if (level === 1 && sheet.stats?.con === undefined) return;
  const record = {
    level,
    die,
    rolls,
    baseline: level === 1 ? 0 : prior!,
    advantage: !!ancestry?.hitDieAdvantage,
    constitutionModifier: level === 1 ? shadowdarkModifier(sheet.stats!.con!) : 0,
    ancestryBonus: level === 1 ? (ancestry?.startingHpBonus ?? 0) : 0,
  };
  const maximum = shadowdarkLevelHp(record);
  if (maximum === undefined) return;
  const current = sheet.hp?.current;
  const hp = {
    maximum,
    current: creation
      ? maximum
      : current === undefined
        ? undefined
        : Math.max(0, Math.min(maximum, current + maximum - (prior ?? current))),
  };
  const title = shadowdarkTitle(characterClass?.titles, level, sheet.alignment) ?? sheet.title;
  const patch: Partial<Sheet> = {
    level,
    xp: 0,
    hp,
    title,
    hpRecords: [...(sheet.hpRecords ?? []), { ...record, maximum }],
    advancement: [
      ...(sheet.advancement ?? []).filter((r) => r.level !== level),
      { level, previousXp: sheet.xp ?? 0, override },
    ],
  };
  return patch;
}
