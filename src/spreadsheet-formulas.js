import { tokenize } from 'excel-formula-tokenizer';
import { asText, changesCellContent, indexCells, keyFor, maxCols, maxRows, parseAddress, pendingNumber } from './sheet-grid.js';

const blank = null;
const unavailable = Symbol('Uncalculated formula');
const errors = new Map([
  '#DIV/0!', '#N/A', '#NAME?', '#NULL!', '#NUM!', '#REF!', '#VALUE!', '#CYCLE!',
].map(code => [code, { code }]));
const operators = new Map(Object.entries({
  '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1,
  '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5,
}));
const syntaxCache = new Map();
const workbookCache = new WeakMap();

function parse(tokens) {
  let index = 0;
  const at = (type, subtype) => tokens[index]?.type === type
    && (subtype === undefined || tokens[index].subtype === subtype);
  function close(type) {
    if (!at(type, 'stop') || tokens[index].value !== '') throw unavailable;
    index++;
  }
  function operand() {
    if (at('operator-prefix')) {
      const { value: operator } = tokens[index++];
      if (operator !== '-' && operator !== '+') throw unavailable;
      return { type: 'unary', operator, value: operand() };
    }
    if (at('subexpression', 'start')) {
      index++;
      const value = expression(0);
      close('subexpression');
      return value;
    }
    if (at('function', 'start')) {
      const name = tokens[index++].value.toUpperCase();
      const args = [];
      if (!at('function', 'stop')) {
        do {
          if (at('argument') || at('function', 'stop')) args.push({ type: 'literal', value: blank });
          else args.push(expression(0));
          if (!at('argument')) break;
          index++;
        } while (index < tokens.length);
      }
      close('function');
      return { type: 'function', name, args };
    }
    if (!at('operand')) throw unavailable;
    const { subtype, value } = tokens[index++];
    if (subtype === 'range' || subtype === 'error') return { type: subtype, value };
    if (subtype === 'number') return { type: 'literal', value: Number(value) };
    if (subtype === 'logical') return { type: 'literal', value: value.toUpperCase() === 'TRUE' };
    if (subtype === 'text') return { type: 'literal', value };
    throw unavailable;
  }
  function expression(minimum) {
    let node = operand();
    while (at('operator-postfix') && tokens[index].value === '%') {
      index++;
      node = { type: 'unary', operator: '%', value: node };
    }
    while (at('operator-infix')) {
      const operator = tokens[index].value;
      const precedence = operators.get(operator);
      if (!precedence || precedence < minimum) break;
      index++;
      node = { type: 'binary', operator, left: node, right: expression(precedence + 1) };
    }
    return node;
  }
  const tree = expression(0);
  if (index !== tokens.length) throw unavailable;
  return tree;
}

function formulaTree(formula) {
  if (syntaxCache.has(formula)) return syntaxCache.get(formula);
  let result = null;
  if (formula.length <= 8192) {
    try {
      const tokens = tokenize(formula);
      if (tokens.length <= 1024) result = parse(tokens);
    } catch { /* Excel retains the original formula and its last known result. */ }
  }
  if (syntaxCache.size >= 4096) syntaxCache.delete(syntaxCache.keys().next().value);
  syntaxCache.set(formula, result);
  return result;
}

function sheetOrder(value) {
  if (typeof value === 'number' || value === blank) return 0;
  return typeof value === 'string' ? 1 : 2;
}

function compare(a, b) {
  if (a === blank) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === blank) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  if (typeof a !== typeof b) return sheetOrder(a) - sheetOrder(b);
  if (typeof a === 'string') {
    a = a.toUpperCase();
    b = b.toUpperCase();
  }
  return a === b ? 0 : a < b ? -1 : 1;
}

function number(value) {
  if (typeof value === 'number') return value;
  if (value === blank || typeof value === 'boolean') return Number(value);
  if (typeof value === 'string') {
    const converted = pendingNumber(value.trim());
    if (converted !== undefined) return converted;
  }
  throw errors.get('#VALUE!');
}

function finite(value) {
  if (!Number.isFinite(value)) throw errors.get('#NUM!');
  return Object.is(value, -0) ? 0 : value;
}

function calculateBinary(operator, a, b) {
  switch (operator) {
    case '=': return compare(a, b) === 0;
    case '<>': return compare(a, b) !== 0;
    case '<': return compare(a, b) < 0;
    case '>': return compare(a, b) > 0;
    case '<=': return compare(a, b) <= 0;
    case '>=': return compare(a, b) >= 0;
    case '&': {
      const text = asText(a) + asText(b);
      if (text.length > 32767) throw errors.get('#VALUE!');
      return text;
    }
    default: {
      const x = number(a);
      const y = number(b);
      if (operator === '+') return finite(x + y);
      if (operator === '-') return finite(x - y);
      if (operator === '*') return finite(x * y);
      if (operator === '^') return finite(x ** y);
      if (y === 0) throw errors.get('#DIV/0!');
      return finite(x / y);
    }
  }
}

function indexWorkbook(sheets) {
  let index = workbookCache.get(sheets);
  if (!index) {
    index = sheets.map(sheet => ({
      cells: indexCells(sheet.cells),
      pictures: new Set((sheet.images ?? []).map(([row, col]) => keyFor(row, col))),
      formulas: sheet.cells.filter(cell => typeof cell[3] === 'string'),
    }));
    workbookCache.set(sheets, index);
  }
  return index;
}

function parseReference(value, sheet, names) {
  const separator = value.lastIndexOf('!');
  if (separator !== -1) {
    const name = value.slice(0, separator).replace(/^'(.*)'$/us, '$1').replaceAll("''", "'");
    if (/[\[\]:]/u.test(name)) throw unavailable;
    sheet = names.get(name.toUpperCase());
    if (sheet === undefined) throw errors.get('#REF!');
    value = value.slice(separator + 1);
  }
  const ends = value.split(':');
  if (ends.length === 2 && ends.every(end => /^\$?[A-Z]{1,3}$/iu.test(end))) {
    ends[0] += '1';
    ends[1] += String(maxRows);
  } else if (ends.length === 2 && ends.every(end => /^\$?[1-9]\d{0,6}$/u.test(end))) {
    ends[0] = 'A' + ends[0];
    ends[1] = 'XFD' + ends[1];
  }
  if (ends.length > 2 || !ends.every(end => /^\$?[A-Z]{1,3}\$?[1-9]\d{0,6}$/iu.test(end))) {
    throw unavailable;
  }
  const a = parseAddress(ends[0]);
  const b = parseAddress(ends[1] ?? ends[0]);
  if (!a || !b) throw errors.get('#REF!');
  return { sheet, top: Math.min(a.row, b.row), bottom: Math.max(a.row, b.row),
    left: Math.min(a.col, b.col), right: Math.max(a.col, b.col), single: ends.length === 1 };
}

function inputValue(text) {
  if (typeof text !== 'string') return blank;
  if (text === '') return blank;
  if (text.startsWith("'")) return text.slice(1);
  return pendingNumber(text) ?? text;
}

const formulaEdit = change => !change.image && typeof change.value === 'string' && change.value.startsWith('=');
const isReference = value => value !== blank && typeof value === 'object';
const aggregate = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'PRODUCT']);
const math = new Map(Object.entries({
  ABS: [1, Math.abs], SQRT: [1, Math.sqrt], INT: [1, Math.floor],
  POWER: [2, Math.pow],
  MOD: [2, (value, divisor) => {
    if (divisor === 0) throw errors.get('#DIV/0!');
    return (value % divisor + divisor) % divisor;
  }],
  ROUND: [2, (value, places) => {
    const scale = 10 ** Math.max(-308, Math.min(308, Math.trunc(places)));
    return Math.sign(value) * Math.round(Math.abs(value) * scale) / scale;
  }],
}));

// Each result is scalar. Unsupported formulas and those that depend on them
// retain their Excel expression or cached result rather than guessing a value.
export function calculateSpreadsheet(sheets, changes = []) {
  const results = new Map();
  const original = indexWorkbook(sheets);
  const names = new Map(sheets.map(({ name }, index) => [name.toUpperCase(), index]));
  const edited = sheets.map(() => new Map());
  for (const change of changes) {
    if (changesCellContent(change)) edited[change.sheet]?.set(keyFor(change.row, change.col), change);
  }
  if (!original.some(sheet => sheet.formulas.length)
    && !changes.some(formulaEdit)) return results;

  const memo = sheets.map(() => new Map());
  const visiting = sheets.map(() => new Set());
  let remaining = 1_000_000;
  let remainingText = 4 * 1024 * 1024;
  let depth = 0;
  function tick() {
    if (--remaining < 0) throw unavailable;
  }
  function formulaAt(sheet, key) {
    const change = edited[sheet].get(key);
    if (change) return formulaEdit(change) ? change.value : null;
    return original[sheet].pictures.has(key) ? null : original[sheet].cells.get(key)?.[3];
  }
  function valueAt(sheet, row, col) {
    tick();
    const key = keyFor(row, col);
    const formula = formulaAt(sheet, key);
    if (!formula) {
      const change = edited[sheet].get(key);
      if (change) return change.image ? blank : inputValue(change.value);
      return original[sheet].pictures.has(key) ? blank : original[sheet].cells.get(key)?.[2] ?? blank;
    }
    const sheetMemo = memo[sheet];
    if (sheetMemo.has(key)) {
      const cached = sheetMemo.get(key);
      if (cached === unavailable || isReference(cached)) throw cached;
      return cached;
    }
    if (visiting[sheet].has(key)) throw errors.get('#CYCLE!');
    if (depth >= 96) throw unavailable;
    depth++;
    visiting[sheet].add(key);
    try {
      const tree = formulaTree(formula);
      if (!tree) throw unavailable;
      const value = scalar(evaluate(tree, sheet)) ?? 0;
      if (typeof value === 'string') {
        remainingText -= value.length;
        if (remainingText < 0) throw unavailable;
      }
      sheetMemo.set(key, value);
      return value;
    } catch (error) {
      const result = errors.has(error?.code) ? error : unavailable;
      sheetMemo.set(key, result);
      throw result;
    } finally {
      depth--;
      visiting[sheet].delete(key);
    }
  }
  function scalar(value) {
    if (!isReference(value)) return value;
    if (!value.single) throw unavailable; // No array spill in the cell editor.
    return valueAt(value.sheet, value.top, value.left);
  }
  function* cellsIn(value, keepErrors = false) {
    if (!isReference(value)) { yield value; return; }
    const { sheet, top, left, bottom, right } = value;
    const cells = original[sheet].cells;
    const edits = edited[sheet];
    const count = (bottom - top + 1) * (right - left + 1);
    function cell(row, col) {
      try { return valueAt(sheet, row, col); }
      catch (error) {
        if (keepErrors && errors.has(error?.code) && error.code !== '#CYCLE!') return error;
        throw error;
      }
    }
    if (count < cells.size + edits.size + 1) {
      for (let row = top; row <= bottom; row++) {
        for (let col = left; col <= right; col++) yield cell(row, col);
      }
      return;
    }
    // Scan the stored entries for large ranges instead of constructing a dense
    // rectangular array, even for an entire row or column.
    for (const entries of [cells, edits]) {
      for (const key of entries.keys()) {
        tick();
        if (entries === edits && cells.has(key)) continue;
        const row = Math.floor(key / maxCols);
        const col = key % maxCols;
        if (row >= top && row <= bottom && col >= left && col <= right) {
          yield cell(row, col);
        }
      }
    }
  }
  function aggregateValues(name, args, sheet) {
    let total = 0;
    let count = 0;
    let product = 1;
    let min = Infinity;
    let max = -Infinity;
    for (const arg of args) {
      let argument;
      try { argument = evaluate(arg, sheet); }
      catch (error) {
        if (name !== 'COUNTA' || !errors.has(error?.code) || error.code === '#CYCLE!') throw error;
        count++;
        continue;
      }
      for (let value of cellsIn(argument, name === 'COUNT' || name === 'COUNTA')) {
        if (name === 'COUNTA') {
          if (value !== blank) count++;
          continue;
        }
        if (!isReference(argument) && value !== blank) {
          if (name === 'COUNT') {
            if (typeof value !== 'number' && typeof value !== 'boolean'
              && pendingNumber(value.trim()) === undefined) continue;
          }
          value = number(value);
        }
        if (typeof value !== 'number') continue;
        count++;
        total += value;
        product *= value;
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
    if (name === 'COUNT' || name === 'COUNTA') return count;
    if (name === 'AVERAGE') {
      if (!count) throw errors.get('#DIV/0!');
      return finite(total / count);
    }
    if (name === 'MIN') return count ? min : 0;
    if (name === 'MAX') return count ? max : 0;
    if (name === 'PRODUCT') return count ? finite(product) : 0;
    return finite(total);
  }
  function logical(value) {
    if (typeof value === 'string') {
      if (value.toUpperCase() === 'TRUE') return true;
      if (value.toUpperCase() === 'FALSE') return false;
      throw errors.get('#VALUE!');
    }
    return Boolean(value);
  }
  function call({ name, args }, sheet) {
    const argument = index => args[index] ? scalar(evaluate(args[index], sheet)) : blank;
    if (name === 'IF' && args.length >= 2 && args.length <= 3) {
      return logical(argument(0)) ? argument(1) : args.length > 2 ? argument(2) : false;
    }
    if (name === 'IFERROR' && args.length === 2) {
      try { return argument(0); }
      catch (error) {
        if (!errors.has(error?.code) || error.code === '#CYCLE!') throw error;
        return argument(1);
      }
    }
    if (name === 'NOT' && args.length === 1) return !logical(argument(0));
    if (name === 'AND' || name === 'OR') {
      let found = false;
      let result = name === 'AND';
      for (const arg of args) {
        const value = evaluate(arg, sheet);
        for (const item of cellsIn(value)) {
          if (item === blank || (isReference(value) && typeof item === 'string')) continue;
          const truth = logical(item);
          result = name === 'AND' ? result && truth : result || truth;
          found = true;
        }
      }
      if (!found) throw errors.get('#VALUE!');
      return result;
    }
    if (aggregate.has(name)) return aggregateValues(name, args, sheet);
    const operation = math.get(name);
    if (!operation || args.length !== operation[0]) throw unavailable;
    return finite(operation[1](...args.map((_, index) => number(argument(index)))));
  }
  function evaluate(node, sheet) {
    tick();
    if (node.type === 'literal') return node.value;
    if (node.type === 'error') throw errors.get(node.value) ?? unavailable;
    if (node.type === 'range') return parseReference(node.value, sheet, names);
    if (node.type === 'unary') {
      const value = number(scalar(evaluate(node.value, sheet)));
      return node.operator === '%' ? value / 100 : node.operator === '-' ? -value : value;
    }
    if (node.type === 'binary') {
      return calculateBinary(node.operator, scalar(evaluate(node.left, sheet)), scalar(evaluate(node.right, sheet)));
    }
    return call(node, sheet);
  }
  function recalculate(sheet, row, col) {
    if (remaining < 0) return;
    if (!formulaAt(sheet, keyFor(row, col))) return;
    const address = sheet + ':' + row + ':' + col;
    try { results.set(address, valueAt(sheet, row, col)); }
    catch (error) { if (errors.has(error?.code)) results.set(address, error.code); }
  }
  for (let sheet = 0; sheet < sheets.length && remaining >= 0; sheet++) {
    for (const [row, col] of original[sheet].formulas) recalculate(sheet, row, col);
    for (const change of edited[sheet].values()) {
      if (formulaEdit(change)) recalculate(sheet, change.row, change.col);
    }
  }
  return results;
}
