import { equippedInventory, wornScores, type PhysicalAbilityAward } from './equippedAbilityScores';
import { prisma } from '../config/database';
import { shadowdarkModifier } from '../utils/rules/shadowdark';
import type { ControlledAbilityCheck, DiceRollInput } from '../validators/dice';

/** Read authority and the score from one database snapshot. A detached sheet,
 * revoked controller or token left on a prepared map confers no authority. */
export async function controlledAbilityRoll(campaignId: string, userId: string, check: ControlledAbilityCheck): Promise<DiceRollInput | null> {
  const binding = JSON.stringify([{ id: check.tokenId, controlledBy: userId, characterId: check.characterId, visible: true }]);
  const [row] = await prisma.$queryRaw<Array<{ score: unknown; inventory: unknown; awards: PhysicalAbilityAward[] }>>`
    SELECT ch.data -> 'stats' -> ${check.ability}::text AS score, ch.data -> 'inventory' AS inventory,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', a."itemId", 'identified', a.identified,
                                'provenance', jsonb_build_object('wornAbility', a.provenance -> 'wornAbility'))), '[]'::jsonb)
       FROM "AwardedMagicItem" a WHERE a."characterId" = ch.id AND a."campaignId" = c.id
       AND a.provenance ? 'wornAbility') AS awards
    FROM "Campaign" c
    JOIN "Map" m ON m.id = c."currentMapId" AND m."campaignId" = c.id
    JOIN "Character" ch ON ch.id = ${check.characterId} AND ch."campaignId" = c.id
    JOIN "CampaignMembership" owner ON owner."campaignId" = c.id AND owner."userId" = ch."userId"
    JOIN "CampaignMembership" player ON player."campaignId" = c.id AND player."userId" = ${userId}
    WHERE c.id = ${campaignId} AND c."gameSystem" = 'SHADOWDARK' AND ch."gameSystem" = c."gameSystem"
      AND player.role = 'PLAYER' AND m.tokens @> ${binding}::jsonb
  `;
  if (!row) return null;
  const score = wornScores(equippedInventory({ inventory: row.inventory }), row.awards)[check.ability] ?? row.score;
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 99) return null;
  const bonus = shadowdarkModifier(score);
  const dice = { normal: '1d20', advantage: '2d20kh1', disadvantage: '2d20kl1' }[check.mode];
  // Other recipients may see a silhouette. Never publish a controller-only token or sheet name.
  return { expression: `${dice}${bonus < 0 ? '' : '+'}${bonus}`, purpose: `${check.ability.toUpperCase()} check` };
}
