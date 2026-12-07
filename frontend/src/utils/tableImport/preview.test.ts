import { describe, expect, it } from 'vitest';
import { pastedTablePreview } from './preview';

describe('pasted random table previews', () => {
  it('preserves dice ranges and escaped Markdown pipes', () => {
    const table = pastedTablePreview('| d6 | Result |\n|---|---|\n| 1–2 | Left \\| right |\n| 3-6 | Bridge |', 'markdown', 'workshop');
    expect(table).toEqual({ id: 'workshop', name: '', kind: 'range', dice: 'd6', entries: [
      { from: 1, to: 2, text: 'Left | right' },
      { from: 3, to: 6, text: 'Bridge' },
    ] });
  });

  it('imports weighted CSV and TSV without splitting quoted result text', () => {
    expect(pastedTablePreview('Weight,Result\r\n2,"A, ""quoted"" result"\r\n1,"Two\nlines"', 'csv', 'workshop').entries)
      .toEqual([{ weight: 2, text: 'A, "quoted" result' }, { weight: 1, text: 'Two lines' }]);
    expect(pastedTablePreview('d2\tResult\n1\tRoot\n2\tBranch', 'tsv', 'workshop').entries)
      .toEqual([{ from: 1, to: 1, text: 'Root' }, { from: 2, to: 2, text: 'Branch' }]);
  });

  it('treats plain results equally and refuses malformed input', () => {
    expect(pastedTablePreview('Root\n\nBranch', 'text', 'workshop').entries)
      .toEqual([{ weight: 1, text: 'Root' }, { weight: 1, text: 'Branch' }]);
    expect(() => pastedTablePreview('Weight,Result\n2,"Unfinished', 'csv', 'workshop')).toThrow('quote');
    expect(() => pastedTablePreview('Weight,Result,Other\n2,Root,Extra', 'csv', 'workshop')).toThrow('two columns');
    expect(() => pastedTablePreview('Chance,Result\n2,Root', 'csv', 'workshop')).toThrow('dice expression');
  });
});
