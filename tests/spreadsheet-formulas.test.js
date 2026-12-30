import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateSpreadsheet } from '../src/spreadsheet-formulas.js';

const edit = (sheet, row, col, value) => ({ sheet, row, col, value });

test('calc updates ranges, cross-sheet references, comparisons and draft formulas', () => {
  const sheets = [
    { name: 'Итоги', cells: [
      [0, 0, 'old', '=SUM(\'Продажи за июнь\'!$A$1:$A$3)'],
      [0, 1, 'cached', '=IF(A1>=20,"yes","no")'],
      [0, 2, 0, '=AVERAGE(\'Продажи за июнь\'!A:A)'],
      [0, 3, 0, '=-(A1+2)*20%'],
    ] },
    { name: 'Продажи за июнь', cells: [[0, 0, 2], [1, 0, 5], [2, 0, '007']] },
  ];
  const results = calculateSpreadsheet(sheets, [
    edit(1, 1, 0, '18'),
    edit(0, 1, 0, '=A1+10'),
  ]);
  assert.deepEqual(Object.fromEntries(results), {
    '0:0:0': 20, '0:0:1': 'yes', '0:0:2': 10, '0:0:3': -4.4, '0:1:0': 30,
  });
  assert.equal(sheets[0].cells[0][2], 'old');
  assert.equal(sheets[1].cells[1][2], 5);
});

test('sparse ranges count an edited cell once and treat in-cell pictures as blank', () => {
  const sheets = [{
    name: 'Лист1',
    cells: [
      [0, 0, 75], [1, 0, 5], [2, 0, 'placeholder'], [1048575, 0, 10],
      [0, 1, 0, '=SUM(A:A)'], [0, 2, 0, '=COUNT(A:A)'],
    ],
    images: [[2, 0, 'data:image/png;base64,fixture']],
  }];
  const results = calculateSpreadsheet(sheets, [
    { ...edit(0, 0, 0, ''), image: 'data:image/png;base64,fixture' },
    edit(0, 1, 0, '12'),
    edit(0, 3, 0, '3'),
  ]);
  assert.deepEqual(Object.fromEntries(results), { '0:0:1': 25, '0:0:2': 3 });
});

test('calc handles errors and lazy IF, and leaves unsupported Excel formulas untouched', () => {
  const sheets = [{ name: 'Лист1', cells: [
    [0, 0, 0, '=B1+1'], [0, 1, 0, '=A1+1'], [0, 2, 0, '=1/0'],
    [0, 3, 0, '=IF(FALSE,A1,IFERROR(C1,19))'],
    [0, 4, 'cached', '=WEBSERVICE("https://example.test/")'],
    [0, 5, 'cached', '=E1+1'],
    [0, 6, 'cached', "='[external.xlsx]Sheet1'!A1"],
    [0, 7, 'cached', '=SUM(1,2'],
    [0, 8, 0, '=COUNT(C1:C2)'],
    [0, 9, 0, '=COUNTA(C1:C2)'],
  ] }];
  assert.deepEqual(Object.fromEntries(calculateSpreadsheet(sheets)), {
    '0:0:0': '#CYCLE!', '0:0:1': '#CYCLE!', '0:0:2': '#DIV/0!', '0:0:3': 19,
    '0:0:8': 0, '0:0:9': 1,
  });
});
