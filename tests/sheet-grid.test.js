import test from 'node:test';
import assert from 'node:assert/strict';
import {
  address, columnName, copyRange, keyFor, maxChanges, maxCols, maxRows,
  indexCells, parseAddress, parseTSV, pendingNumber, selectionRange,
  maxSheetColumnWidth, maxSheetRowHeight, minSheetColumnWidth, minSheetRowHeight,
  sheetColumnLayout, sheetColumnWidth, sheetRowHeight, sheetRowLayout,
} from '../src/sheet-grid.js';

test('Cell navigation covers Excel limits and rejects malformed or out-of-bounds addresses', () => {
  for (const [col, label] of [[0, 'A'], [25, 'Z'], [26, 'AA'], [52, 'BA'], [702, 'AAA'], [maxCols - 1, 'XFD']]) {
    assert.equal(columnName(col), label);
    const point = { row: maxRows - 1, col };
    assert.deepEqual(parseAddress(address(point)), point);
  }
  assert.deepEqual(parseAddress(' $ab$5 '), { row: 4, col: 27 });
  for (const invalid of ['A', '1', 'A0', 'A-1', 'XFE1', 'A1048577', '1A', 'C4:D5']) assert.equal(parseAddress(invalid), null);
  assert.equal(parseAddress('B3', 2, 2), null);
  assert.equal(parseAddress('C2', 2, 2), null);
  assert.equal(parseAddress(null), null);
  assert.ok(keyFor(maxRows - 1, maxCols - 1) < Number.MAX_SAFE_INTEGER);
  assert.equal(keyFor(1, maxCols - 1) + 1, keyFor(2, 0));
});

test('Sparse lookup is reused until a sheet is replaced, including the last Excel cell', () => {
  const cells = [[0, 0, 'old'], [maxRows - 1, maxCols - 1, 21, '=7*3']];
  const index = indexCells(cells);
  assert.equal(index.size, 2);
  assert.equal(index.get(keyFor(maxRows - 1, maxCols - 1)), cells[1]);
  assert.equal(indexCells(cells), index);
  assert.equal(indexCells([[0, 0, 'new']]).get(0)[2], 'new');
  assert.equal(index.get(0)[2], 'old');
});

test('Row geometry keeps custom and picture heights sparse through Excel’s last row', () => {
  const last = maxRows - 1;
  const images = new Map([[keyFor(2, 0), true], [keyFor(4, 0), true], [keyFor(4, 7), true]]);
  const heights = new Map([[last, 900], [3, 10], [2, sheetRowHeight]]);
  const { top, height, at } = sheetRowLayout(images, heights);

  assert.equal(height(0), sheetRowHeight);
  assert.equal(height(2), sheetRowHeight, 'an explicit default height overrides the picture height');
  assert.equal(height(3), minSheetRowHeight);
  assert.equal(height(4), 72);
  assert.equal(height(last), maxSheetRowHeight);
  assert.equal(top(4), 3 * sheetRowHeight + minSheetRowHeight);
  assert.equal(top(last), last * sheetRowHeight + minSheetRowHeight + 72 - 2 * sheetRowHeight);
  assert.equal(top(maxRows), top(last) + height(last));
  for (const row of [0, 2, 3, 4, 5, 800_000, last]) {
    assert.equal(at(top(row)), row);
    assert.equal(at(top(row + 1) - 0.25), row);
  }
  assert.equal(at(-20), 0);
  assert.equal(at(top(maxRows) + 10), last);
});

test('Column geometry uses imported width spans and overrides through the last Excel column', () => {
  const last = maxCols - 1;
  const spans = [[1, 4, 50], [3, 5, 100], [last - 1, maxCols, 150]];
  const edits = [[2, 240], [3, 20], [last, 2000]];
  const { top, height, at } = sheetColumnLayout(spans, edits);

  assert.deepEqual([0, 1, 2, 3, 4, 5].map(height), [sheetColumnWidth, 50, 240, minSheetColumnWidth, 100, sheetColumnWidth]);
  assert.equal(height(last - 1), 150);
  assert.equal(height(last), maxSheetColumnWidth);
  assert.equal(top(5), sheetColumnWidth + 50 + 240 + minSheetColumnWidth + 100);
  assert.equal(top(last), top(5) + (last - 6) * sheetColumnWidth + 150);
  assert.equal(top(maxCols), top(last) + height(last));
  for (const col of [0, 1, 2, 3, 4, 5, 15_000, last - 1, last]) {
    assert.equal(at(top(col)), col);
    assert.equal(at(top(col + 1) - 0.25), col);
  }
  assert.equal(at(-20), 0);
  assert.equal(at(top(maxCols) + 10), last);
});

test('Selection sums use the XLSX number rules before the first save', () => {
  for (const value of ['12', '0', '-0.25', '+1e-3', '123456789012345']) assert.equal(pendingNumber(value), Number(value));
  for (const text of ['=2+2', '007', '+007', '1234567890123456', '0xff', ' 2', '1e500', '', 'true']) {
    assert.equal(pendingNumber(text), undefined);
  }
});

test('Range selection normalizes reverse drags and clipboard text retains quoted tabs, quotes and line breaks', () => {
  const range = selectionRange(parseAddress('D4'), parseAddress('B3'));
  assert.deepEqual(range, { top: 2, bottom: 3, left: 1, right: 3, size: 6, label: 'B3:D4' });
  const matrix = [[0, 'Один\tдва', '"Слово"'], ['Две\nстроки', false, null]];
  const text = copyRange(range, (r, c) => matrix[r - 2][c - 1]);
  assert.equal(text, '0\t"Один\tдва"\t"""Слово"""\n"Две\nстроки"\tFALSE\t');
  assert.deepEqual(parseTSV(text.replaceAll('\n', '\r\n') + '\r\n').map(cell => cell.value),
    ['0', 'Один\tдва', '"Слово"', 'Две\nстроки', 'FALSE', '']);
  assert.deepEqual(parseTSV('=A3+B3\n007\n\n'), [
    { row: 0, col: 0, value: '=A3+B3' }, { row: 1, col: 0, value: '007' }, { row: 2, col: 0, value: '' },
  ]);
  assert.equal(parseTSV(copyRange(selectionRange(parseAddress('A1'), parseAddress('A2')), () => '')).length, 2);
});

test('Clipboard rejects excessive ranges before reading or editing cells', () => {
  const range = selectionRange(parseAddress('A1'), parseAddress('XFD1048576'));
  assert.throws(() => copyRange(range, () => assert.fail('Unexpected cell access')), /5 000/u);
  assert.throws(() => parseTSV('test\n'.repeat(maxChanges + 1)), /5 000/u);
  assert.throws(() => parseTSV('a'.repeat(32768)), /32 767/u);
});
