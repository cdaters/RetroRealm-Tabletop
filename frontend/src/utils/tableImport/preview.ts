import type { RandomTable } from '@/types/randomTables';
import { readDelimited } from './delimited';
import { isDelimiterRow, splitTableLine } from './markdown';

export type PasteFormat = 'markdown' | 'csv' | 'tsv' | 'text';

export function pastedTablePreview(text: string, format: PasteFormat, id: string): RandomTable {
  if (!text.trim() || text.length > 125_000) throw new Error('Paste a table under 125,000 characters.');
  if (format === 'text') {
    const entries = text.split(/\r?\n/).map(result => result.trim()).filter(Boolean)
      .map(result => ({ text: result, weight: 1 }));
    if (entries.length > 100 || entries.some(entry => entry.text.length > 1000)) throw new Error('Use up to 100 results of 1,000 characters each.');
    return { id, name: '', kind: 'weighted', entries };
  }

  let rows: string[][];
  if (format === 'markdown') {
    const lines = text.trim().split(/\r?\n/).map(splitTableLine);
    if (!lines[1] || !isDelimiterRow(lines[1], 2) || lines.some(line => !line.pipes)) {
      throw new Error('Paste one Markdown table with two columns and a header.');
    }
    rows = [lines[0].cells, ...lines.slice(2).map(line => line.cells)];
  } else {
    rows = readDelimited(text.trim(), format === 'csv' ? ',' : '\t');
  }

  const [header, ...entries] = rows;
  const key = header?.[0]?.trim().toLowerCase() ?? '';
  if (header?.length !== 2 || entries.length < 1 || entries.length > 100 ||
      entries.some(entry => entry.length !== 2 || !entry[1].trim() || entry[1].length > 1000)) {
    throw new Error('Use one table with two columns, a header and up to 100 results.');
  }
  if (key === 'weight' || key === 'weights') {
    return { id, name: '', kind: 'weighted', entries: entries.map(([cell, text]) => {
      const weight = Number(cell);
      if (!/^\d+$/.test(cell.trim()) || weight < 1 || weight > 1000) throw new Error('Enter a whole-number weight between 1 and 1,000.');
      return { weight, text: text.trim() };
    }) };
  }
  if (!/^(\d{1,2})?d[1-9]\d{0,3}([+-]\d{1,4})?$/.test(key)) {
    throw new Error('Name the first column with a dice expression such as d6, or use Weight.');
  }
  return { id, name: '', kind: 'range', dice: key, entries: entries.map(([cell, text]) => {
    const matched = /^(-?\d+)(?:\s*[-–—]\s*(-?\d+))?$/.exec(cell.trim());
    if (!matched) throw new Error('Enter a die total or a range such as 3–6 in each row.');
    const from = Number(matched[1]);
    const to = Number(matched[2] ?? matched[1]);
    if (from > to || from < -10_000 || to > 10_000) throw new Error('Check that each range has valid endpoints in increasing order.');
    return { from, to, text: text.trim() };
  }) };
}
