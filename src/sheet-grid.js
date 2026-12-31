export const maxRows = 1_048_576;
export const maxCols = 16_384;
export const maxChanges = 5000;
export const maxCellLength = 32_767;
export const tooManyCells = 'Выбери не больше 5 000 ячеек за один раз.';
export const sheetRowHeight = 28;
export const sheetColumnWidth = 136;
export const minSheetRowHeight = 16;
export const maxSheetRowHeight = 545;
export const minSheetColumnWidth = 32;
export const maxSheetColumnWidth = 1785;
const imageRowHeight = 72;

// Store only the prefix corrections to the default size, including negative corrections.
function sheetAxisLayout(sizes, standard, count) {
  const sorted = [...sizes].filter(([, pixels]) => pixels !== standard).sort(([a], [b]) => a - b);
  const corrections = [0];
  for (const [, pixels] of sorted) corrections.push(corrections.at(-1) + pixels - standard);

  const height = index => sizes.get(index) ?? standard;
  function top(index) {
    let first = 0;
    let last = sorted.length;
    while (first < last) {
      const middle = Math.floor((first + last) / 2);
      if (sorted[middle][0] < index) first = middle + 1;
      else last = middle;
    }
    return index * standard + corrections[first];
  }
  function at(offset) {
    let first = 0;
    let last = count;
    while (first + 1 < last) {
      const middle = Math.floor((first + last) / 2);
      if (top(middle) <= offset) first = middle;
      else last = middle;
    }
    return first;
  }
  return { top, height, at };
}

function applySizes(sizes, edits, count, minimum, maximum) {
  for (const [index, pixels] of edits) {
    if (Number.isInteger(index) && index >= 0 && index < count && Number.isFinite(pixels)) {
      sizes.set(index, Math.min(maximum, Math.max(minimum, pixels)));
    }
  }
}

export function sheetRowLayout(images, heights = []) {
  const sizes = new Map();
  for (const key of images.keys()) {
    const row = Math.floor(key / maxCols);
    if (row >= 0 && row < maxRows) sizes.set(row, imageRowHeight);
  }
  applySizes(sizes, heights, maxRows, minSheetRowHeight, maxSheetRowHeight);
  return sheetAxisLayout(sizes, sheetRowHeight, maxRows);
}

export function sheetColumnLayout(widths = [], edits = []) {
  const sizes = new Map();
  for (const [start, end, pixels] of widths) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || !Number.isFinite(pixels)) continue;
    const width = Math.min(maxSheetColumnWidth, Math.max(minSheetColumnWidth, pixels));
    const limit = Math.min(end, maxCols);
    for (let col = Math.max(0, start); col < limit; col++) sizes.set(col, width);
  }
  applySizes(sizes, edits, maxCols, minSheetColumnWidth, maxSheetColumnWidth);
  return sheetAxisLayout(sizes, sheetColumnWidth, maxCols);
}

export function columnName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + (n - 1) % 26) + name;
  }
  return name;
}

export const address = ({ row, col }) => columnName(col) + (row + 1);
export const keyFor = (row, col) => row * maxCols + col;
export const changesCellContent = edit => edit.value !== undefined || edit.image !== undefined;

export function cellFillStyle(fill) {
  if (!/^#[\da-f]{6}$/iu.test(fill ?? '')) return undefined;
  const [red, green, blue] = fill.slice(1).match(/../gu).map(channel => {
    const value = Number.parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return { backgroundColor: fill, color: luminance > 0.18 ? '#000' : '#fff' };
}

export function cellDisplayStyle(fill, format, paper) {
  const fillStyle = cellFillStyle(fill);
  if (!format) return fillStyle;
  return {
    ...fillStyle,
    color: (paper || fillStyle) && format.color ? format.color : fillStyle?.color,
    fontSize: format.fontSize,
    fontWeight: format.bold ? 700 : undefined,
    fontStyle: format.italic ? 'italic' : undefined,
    textAlign: format.horizontal,
    borderBottom: format.bottomBorder ? `1px solid ${format.bottomBorder}` : undefined,
  };
}

// Workbooks are replaced on save/refresh. Reuse an immutable sheet's sparse
// index across tab switches without retaining closed workbooks.
const indices = new WeakMap();
export function indexCells(cells) {
  let index = indices.get(cells);
  if (!index) {
    index = new Map();
    for (const cell of cells) index.set(keyFor(cell[0], cell[1]), cell);
    indices.set(cells, index);
  }
  return index;
}

// Match the XLSX writer so identifiers, e.g. 007 or 16-digit account numbers,
// never contribute to a selection sum, even before the workbook is saved.
export function pendingNumber(text) {
  if (typeof text !== 'string' || text.length > 24 ||
      !/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/iu.test(text) ||
      text.split(/e/iu)[0].replace(/\D/gu, '').length > 15) return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

export function parseAddress(text, rows = maxRows, cols = maxCols) {
  if (typeof text !== 'string') return null;
  const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/u.exec(text.trim().toUpperCase());
  if (!match) return null;
  let col = 0;
  for (const letter of match[1]) col = col * 26 + letter.charCodeAt(0) - 64;
  return col <= cols && Number(match[2]) <= rows ? { row: Number(match[2]) - 1, col: col - 1 } : null;
}

export function selectionRange(first, last) {
  const top = Math.min(first.row, last.row);
  const bottom = Math.max(first.row, last.row);
  const left = Math.min(first.col, last.col);
  const right = Math.max(first.col, last.col);
  const size = (bottom - top + 1) * (right - left + 1);
  const start = address({ row: top, col: left });
  const label = size === 1 ? start : start + ':' + address({ row: bottom, col: right });
  return { top, bottom, left, right, size, label };
}

export function asText(value) {
  return typeof value === 'boolean' ? value ? 'TRUE' : 'FALSE' : String(value ?? '');
}

export function copyRange(range, read) {
  if (range.size > maxChanges) throw new Error(tooManyCells);
  const lines = [];
  for (let row = range.top; row <= range.bottom; row++) {
    const cells = [];
    for (let col = range.left; col <= range.right; col++) {
      const text = asText(read(row, col));
      cells.push(/[\t\r\n"]/u.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text);
    }
    // Encode the last empty one-column row unambiguously, since a trailing
    // newline alone is treated as the exporter's row terminator on paste.
    const line = cells.join('\t');
    lines.push(!line && row === range.bottom && range.size > 1 ? '""' : line);
  }
  return lines.join('\n');
}

// Excel uses tab-separated text with doubled quotes and
// quoted line breaks. Discard only the final clipboard row terminator.
export function parseTSV(text) {
  const cells = [];
  const input = text.replace(/\r\n?/gu, '\n');
  let row = 0;
  let col = 0;
  let pos = 0;
  const quoted = /"((?:[^"]|"")*)"(?=\t|\n|$)/uy;
  while (pos <= input.length) {
    if (cells.length === maxChanges) throw new Error(tooManyCells);
    quoted.lastIndex = pos;
    const match = input[pos] === '"' && quoted.exec(input);
    let value;
    if (match) {
      value = match[1].replaceAll('""', '"');
      pos = quoted.lastIndex;
    } else {
      const start = pos;
      while (pos < input.length && input[pos] !== '\t' && input[pos] !== '\n') pos++;
      value = input.slice(start, pos);
    }
    if (value.length > maxCellLength) throw new Error('В ячейке может быть не больше 32 767 символов.');
    cells.push({ row, col, value });
    if (input[pos] === '\n') {
      if (pos + 1 === input.length) break;
      row++;
      col = 0;
    } else col++;
    pos++;
  }
  return cells;
}
