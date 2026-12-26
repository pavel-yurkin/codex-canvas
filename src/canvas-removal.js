const hideableKinds = new Set(['markdown', 'image', 'file', 'sticky', 'chat']);

export function isRemovalKey(event) {
  return (event.key === 'Delete' || event.key === 'Backspace')
    && !event.repeat && !event.isComposing && !event.defaultPrevented
    && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    && !event.target.closest?.('input, textarea, select, [contenteditable], [role="textbox"], [role="dialog"], [role="menu"]');
}

export function canHideCard(node) {
  return Boolean(node?.id && hideableKinds.has(node.kind)
    && !node.vaultNote && !node.historyOnly && !node.folderOnly);
}

export function canTrashFile(node) {
  // A chat may also own a Markdown transcript or an archived summary.
  return canHideCard(node) && node.kind !== 'chat' && Boolean(node.path);
}
