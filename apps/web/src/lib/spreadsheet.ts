/** What a cell holds. A number has no language, unlike the text `3,50`. */
export type Cell = string | number;

export type SpreadsheetProblem = 'too_large' | 'old_excel' | 'unreadable';

export class SpreadsheetError extends Error {
  constructor(readonly problem: SpreadsheetProblem) {
    super(problem);
  }
}

const MAX_FILE = 5_000_000;
const MAX_UNPACKED = 50_000_000;

/** Reads the first sheet of an Excel file (.xlsx), or a CSV file. The file does not leave the browser. */
export async function readSpreadsheet(file: Blob): Promise<Cell[][]> {
  if (file.size > MAX_FILE) throw new SpreadsheetError('too_large');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const startsWith = (...start: number[]) => start.every((byte, index) => bytes[index] === byte);
  // An .xls file, or an .xlsx file with a password.
  if (startsWith(0xd0, 0xcf, 0x11, 0xe0)) throw new SpreadsheetError('old_excel');
  if (!startsWith(0x50, 0x4b)) return parseCsv(decode(bytes));
  try {
    return await readXlsx(bytes);
  } catch (error) {
    throw error instanceof SpreadsheetError ? error : new SpreadsheetError('unreadable');
  }
}

/** Excel in Belgium saves CSV in the old Windows encoding, unless somebody chooses UTF-8. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** With a semicolon, a comma or a tab, whichever the first line has most of. */
export function parseCsv(text: string): string[][] {
  const [firstLine = ''] = text.split(/\r?\n/, 1);
  const count = (mark: string) => firstLine.split(mark).length;
  const [separator = ';'] = [';', '\t', ','].sort((a, b) => count(b) - count(a));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    row.push(cell);
    cell = '';
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let at = 0; at < text.length; at++) {
    const letter = text.charAt(at);
    if (quoted) {
      if (letter !== '"') cell += letter;
      else if (text[at + 1] === '"') cell += text.charAt(++at);
      else quoted = false;
    } else if (letter === '"' && cell === '') quoted = true;
    else if (letter === separator) endCell();
    else if (letter === '\n') endRow();
    else if (letter !== '\r' || text[at + 1] !== '\n') cell += letter;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

// ---- Excel: a ZIP file with XML in it ---------------------------------------------------------

async function readXlsx(bytes: Uint8Array): Promise<Cell[][]> {
  const files = listZip(bytes);
  let unpacked = 0;
  const open = async (path: string): Promise<Document | null> => {
    const entry = files.get(path);
    if (!entry) return null;
    const content = await unpack(bytes, entry, MAX_UNPACKED - unpacked);
    unpacked += content.length;
    const xml = new TextDecoder().decode(content);
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    if (document.getElementsByTagName('parsererror').length > 0) throw new Error('Bad XML');
    return document;
  };
  const book = await open('xl/workbook.xml');
  const relations = all(await open('xl/_rels/workbook.xml.rels'), 'Relationship');
  const pathOf = (target: string | null | undefined) =>
    target?.startsWith('/') ? target.slice(1) : `xl/${target}`;
  const [firstSheet] = all(book, 'sheet');
  const sheetId = [...(firstSheet?.attributes ?? [])].find(
    ({ name }) => name !== 'id' && name.endsWith(':id'),
  )?.value;
  const sheetRelation = relations.find((it) => it.getAttribute('Id') === sheetId);
  const sheet = await open(pathOf(sheetRelation?.getAttribute('Target')));
  if (!sheet) throw new Error('No sheet');
  const textRelation = relations.find((it) => it.getAttribute('Type')?.endsWith('/sharedStrings'));
  const texts = textRelation ? await open(pathOf(textRelation.getAttribute('Target'))) : null;
  const shared = all(texts, 'si').map(textIn);

  const rows: Cell[][] = [];
  for (const row of all(sheet, 'row')) {
    // Rows and cells that are empty are often left out.
    const index = Number(row.getAttribute('r') ?? rows.length + 1) - 1;
    if (index > 100_000) throw new SpreadsheetError('too_large');
    while (rows.length <= index) rows.push([]);
    const cells: Cell[] = [];
    for (const cell of all(row, 'c')) {
      const column = columnOf(cell.getAttribute('r')) ?? cells.length;
      if (column > 100) continue;
      while (cells.length <= column) cells.push('');
      cells[column] = valueOf(cell, shared);
    }
    rows[index] = cells;
  }
  return rows;
}

/** Some programs put a prefix before every name, so that is left out of it. */
const all = (node: Document | Element | null, name: string): Element[] => [
  ...(node?.getElementsByTagNameNS('*', name) ?? []),
];

/** Text can be in pieces with their own colours. Hints for pronunciation (`rPh`) do not count. */
const textIn = (node: Element): string =>
  all(node, 't')
    .filter((it) => it.parentElement?.localName !== 'rPh')
    .map((it) => it.textContent)
    .join('');

function valueOf(cell: Element, shared: string[]): Cell {
  const type = cell.getAttribute('t') ?? 'n';
  if (type === 'inlineStr') return textIn(cell);
  const value = all(cell, 'v')[0]?.textContent ?? '';
  if (value === '' || type === 'e') return '';
  if (type === 's') return shared[Number(value)] ?? '';
  if (type === 'b') return value === '1' ? 'ja' : 'nee';
  return type === 'n' ? Number(value) : value;
}

/** `C12` is the third column, so 2. */
function columnOf(reference: string | null): number | null {
  const letters = /^[A-Z]+/.exec(reference ?? '')?.[0];
  if (!letters) return null;
  return [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

interface ZipEntry {
  method: number;
  size: number;
  offset: number;
}

function listZip(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  // The list is at the end, before a remark of at most 64 kB.
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('No ZIP file');
  const files = new Map<string, ZipEntry>();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('Bad ZIP file');
    const lengthOf = (field: number) => view.getUint16(at + field, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + lengthOf(28)));
    files.set(name, {
      method: lengthOf(10),
      size: view.getUint32(at + 20, true),
      offset: view.getUint32(at + 42, true),
    });
    at += 46 + lengthOf(28) + lengthOf(30) + lengthOf(32);
  }
  return files;
}

async function unpack(
  bytes: Uint8Array,
  { method, size, offset }: ZipEntry,
  limit: number,
): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
  const packed = bytes.slice(start, start + size);
  if (method === 0) return packed;
  if (method !== 8) throw new Error('Unknown compression');
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const parts: BlobPart[] = [];
  let length = 0;
  // A small file can hold an enormous one, which would use up all the memory.
  const reader = stream.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    length += part.value.length;
    if (length > limit) {
      await reader.cancel();
      throw new SpreadsheetError('too_large');
    }
    parts.push(part.value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
