import { z } from 'zod';
import { rollDice } from '../utils/dice-parser';

export const oracleInput = z.object({
  question: z.string().trim().min(1).max(500),
  odds: z.enum(['unlikely', 'even', 'likely']),
  faces: z.array(z.number().int().min(1).max(20)).min(1).max(2).optional(),
}).strict().refine(
  value => value.faces === undefined || value.faces.length === (value.odds === 'even' ? 1 : 2),
  { path: ['faces'], message: 'Enter one d20 for even odds and two for likely or unlikely odds.' },
);

export type OracleInput = z.infer<typeof oracleInput>;

// SoloDark V1, printed pp. 9–10. Use the die kept by the odds, including for
// the turnabout and extreme result. The Oracle never changes character luck.
export function resolveOracle({ question, odds, faces }: OracleInput) {
  const dice = faces ?? rollDice(odds === 'even' ? '1d20' : '2d20').rolls.flatMap(roll => roll.results ?? []);
  const kept = odds === 'likely' ? Math.max(...dice) : Math.min(...dice);
  return {
    question,
    odds,
    faces: dice,
    kept,
    answer: kept === 10 ? 'twist' : kept > 10 ? 'yes' : 'no',
    turnabout: kept !== 1 && kept % 2 === 1,
    extreme: kept === 1 || kept === 20,
  } as const;
}
