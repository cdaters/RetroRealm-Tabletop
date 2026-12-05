import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { NpcStatBlockSchema } from '../../validators/statBlock';
import { toJson } from '../../utils/prisma-json';
import type { ContentPack } from './contentSchema';

// The same campaign and definition always produce the same template. A retry
// cannot multiply rows and another campaign gets independent snapshots.
function templateId(campaign: string, creature: string) {
  const bytes = createHash('sha256').update(JSON.stringify(['cozyvtt-shadowdark-creature', campaign, creature])).digest();
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex', 0, 16);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

/** Only turn an unambiguous printed attack into roll commands. Keep the
 * whole attack line in Notes for counts, choices, spells and riders. */
function rollableAttacks(line: string) {
  return line.split(/\s+or\s+|,\s+(?=\d+ )/i).flatMap(part => {
    const printed = /^\d+ (.+?) ([+-]\d+) \((\d+d\d+(?:\s*[+-]\s*\d+)?)\)$/i.exec(part.trim());
    return printed ? [{ name: printed[1], description: `${printed[2]} to hit. Damage ${printed[3]}.` }] : [];
  });
}

export function creatureTemplates(pack: ContentPack, campaignId: string): Prisma.CreatureTemplateCreateManyInput[] {
  return (pack.creatures ?? []).map(creature => {
    const alignment = { L: 'Lawful', N: 'Neutral', C: 'Chaotic' }[creature.alignment];
    const reference = [pack.name, pack.sourceVersion, creature.page && `p. ${creature.page}`, `revision ${creature.revision}`].filter(Boolean).join(' · ');
    const statBlock = NpcStatBlockSchema.parse({
      gameSystem: 'SHADOWDARK', level: creature.level, ac: creature.ac, hpMax: creature.hp,
      speed: creature.movement, alignment, attributeModifiers: creature.modifiers,
      // Native printed-modifier sheets use these neutral storage placeholders.
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      actions: rollableAttacks(creature.attacks), traits: creature.traits,
      languages: creature.languages, senses: creature.senses, notes: `Attacks: ${creature.attacks}\n${reference}`,
    });
    return {
      id: templateId(campaignId, creature.id), campaignId, name: creature.name, gameSystem: 'SHADOWDARK',
      source: `pack:${pack.id}`, alignment, statBlock: toJson(statBlock),
    };
  });
}
