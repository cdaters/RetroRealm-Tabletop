import { oracleInput, resolveOracle } from '../soloOracle';

const question = 'Is the gate open?';

it.each([
  [1, 'no', false, true],
  [3, 'no', true, false],
  [9, 'no', true, false],
  [10, 'twist', false, false],
  [11, 'yes', true, false],
  [19, 'yes', true, false],
  [20, 'yes', false, true],
] as const)('classifies face %i', (kept, answer, turnabout, extreme) => {
  expect(resolveOracle({ question, odds: 'even', faces: [kept] })).toMatchObject({ kept, answer, turnabout, extreme });
});

it('keeps the appropriate face and ignores the discarded die when interpreting an answer', () => {
  const faces = [20, 9];
  expect(resolveOracle({ question, odds: 'likely', faces })).toMatchObject({ faces, kept: 20, extreme: true, turnabout: false });
  expect(resolveOracle({ question, odds: 'unlikely', faces })).toMatchObject({ faces, kept: 9, extreme: false, turnabout: true });
});

it('validates physical dice and rolls both digital dice when the odds call for them', () => {
  expect(oracleInput.safeParse({ question, odds: 'even', faces: [1, 2] }).success).toBe(false);
  expect(oracleInput.safeParse({ question, odds: 'likely', faces: [21, 1] }).success).toBe(false);
  expect(oracleInput.safeParse({ question, odds: 'unlikely', faces: [10] }).success).toBe(false);
  const result = resolveOracle({ question, odds: 'likely' });
  expect(result.faces).toHaveLength(2);
  expect(result.kept).toBe(Math.max(...result.faces));
  expect(result.faces.every(face => face >= 1 && face <= 20)).toBe(true);
});
