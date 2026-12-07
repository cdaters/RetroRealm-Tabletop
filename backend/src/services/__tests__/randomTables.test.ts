import { readFileSync } from 'node:fs';
import { resolveRandomTable, validateRandomTables } from '../randomTables';

const source = () => JSON.parse(readFileSync('../Examples/RandomTables/workshop.json', 'utf8'));

it('preserves real 2d6 probabilities and rolls nested tables independently', () => {
  const library = validateRandomTables(source());
  let nested = 0;
  for (let first = 1; first <= 6; first++) {
    for (let second = 1; second <= 6; second++) {
      const result = resolveRandomTable(library, 'cistern-sounds', [[first, second]]);
      if (result.pending) nested++;
    }
  }
  expect(nested).toBe(6);
  expect(resolveRandomTable(library, 'cistern-sounds', [[2, 5], [4]]).steps.map(row => row.total)).toEqual([7, 4]);
  expect(resolveRandomTable(library, 'cistern-sounds', undefined, count => count === 2 ? [2, 5] : [3]).steps.map(row => row.total)).toEqual([7, 3]);
});

it('rejects gaps, overlap, duplicate weight, missing links and cycles', () => {
  const gap = source();
  gap.tables[0].entries[0].to = 5;
  expect(() => validateRandomTables(gap)).toThrow(/gaps and overlaps/);
  gap.tables[0].entries[0].to = 7;
  expect(() => validateRandomTables(gap)).toThrow(/gaps and overlaps/);
  const duplicate = source();
  duplicate.tables[1].entries.push(duplicate.tables[1].entries[0]);
  expect(() => validateRandomTables(duplicate)).toThrow(/identical/);
  const cyclic = source();
  cyclic.tables[1].entries[0].next = 'missing';
  expect(() => validateRandomTables(cyclic)).toThrow(/Missing nested/);
  cyclic.tables[1].entries[0].next = 'cistern-sounds';
  expect(() => validateRandomTables(cyclic)).toThrow(/circle/);
  expect(() => validateRandomTables({
    version: 1,
    tables: Array.from({ length: 9 }, (_, i) => ({
      id: `room-${i}`, name: `Room ${i}`, kind: 'weighted',
      entries: [{ weight: 1, text: 'A door', ...(i < 8 ? { next: `room-${i + 1}` } : {}) }],
    })),
  })).toThrow(/at most|nest up to/);
});

it('rejects impossible faces and extraneous physical rolls', () => {
  const library = validateRandomTables(source());
  expect(() => resolveRandomTable(library, 'cistern-sounds', [[7, 1]])).toThrow(/2 dice/);
  expect(() => resolveRandomTable(library, 'cistern-sounds', [[1, 1], [2]])).toThrow(/unused/);
});


it('resolves the original verb and noun examples from separate dice', () => {
  const library = validateRandomTables(JSON.parse(readFileSync('../Examples/RandomTables/solo-prompts.json', 'utf8')));
  const verb = resolveRandomTable(library, 'workshop-verbs', [[2]]);
  const noun = resolveRandomTable(library, 'workshop-nouns', [[6]]);
  expect(verb.steps[0].text).toBe('Unlatch');
  expect(noun.steps[0].text).toBe('Hinge');
});
