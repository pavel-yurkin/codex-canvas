export const spreadsheetSize = { width: 390, height: 236 };
export const maxSpreadsheetBytes = 32 * 1024 * 1024;
export const maxSpreadsheetImageBytes = 4 * 1024 * 1024;
export const maxSpreadsheetSaveBytes = 8 * 1024 * 1024;
export const spreadsheetAutosaveDelay = 650;

export function spreadsheetExtension(path) {
  return typeof path === 'string' && /\.xlsx$/iu.test(path) ? '.xlsx' : '';
}

export function isSpreadsheet(node) {
  return node?.kind === 'file' && Boolean(spreadsheetExtension(node.path));
}
