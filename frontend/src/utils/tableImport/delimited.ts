// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from Atlas VTT by Fabian Urbanek and contributors.
// Atlas revision: a0eb5c246252c7202db86e04624f3453ff25f273
// Source: src/app/randomTables/import/delimitedTables.ts (readDelimited).
// Adaptation limits parsing to the existing RetroRealm two-column draft.

/** CSV/TSV records, including quoted newlines. An unfinished or malformed quote is rejected. */
export function readDelimited(text: string, separator: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  const finishCell = (): void => {
    if (row.length >= 2 || cell.length > 1000) throw new Error('Use two columns and up to 1,000 characters in each cell.');
    row.push(cell.replace(/\r\n|[\r\n]/g, ' '));
    cell = '';
    closed = false;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else cell += char;
    } else if (char === separator) finishCell();
    else if (char === '\r' || char === '\n') {
      finishCell();
      rows.push(row);
      row = [];
      if (char === '\r' && text[i + 1] === '\n') i++;
    } else if (char === '"' && cell === '' && !closed) quoted = true;
    else {
      if (closed || char === '"') throw new Error('Check the table for an unmatched or misplaced quote.');
      cell += char;
    }
    if (cell.length > 1000) throw new Error('Use two columns and up to 1,000 characters in each cell.');
  }
  if (quoted) throw new Error('Check the table for an unmatched or misplaced quote.');
  if (cell !== '' || row.length > 0 || closed) { finishCell(); rows.push(row); }
  return rows;
}
