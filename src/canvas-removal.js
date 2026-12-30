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

export function canDeleteCard(node) {
  // An imported chat may have no local transcript until its first open.
  return canHideCard(node) && (node.kind === 'chat' || Boolean(node.path));
}

export function planCardRemoval(items, action = 'delete') {
  const deleting = action === 'delete' && items.length > 0 && items.every(canDeleteCard);
  if (!deleting) return { items, deleting, label: 'Скрыть с канваса' };
  const chats = items.filter(item => item.kind === 'chat').length;
  const label = !chats ? items.length === 1 ? 'Удалить файл' : 'Удалить файлы'
    : chats === items.length ? chats === 1 ? 'Удалить чат' : 'Удалить чаты'
    : 'Удалить выбранные карточки';
  return { items, deleting, label };
}

export function removalPaths(item) {
  return item.kind === 'chat' ? [item.path, item.artifactPath].filter(Boolean) : [item.path];
}

export function removalRequest(item) {
  const id = encodeURIComponent(item.id);
  if (item.kind === 'chat') {
    // Send null explicitly for deferred chats. The server rejects a transcript
    // created between opening this confirmation and submitting the deletion.
    return { url: '/chat/' + id, body: {
      path: item.path ?? null, artifactPath: item.artifactPath ?? null, threadId: item.threadId ?? null,
    } };
  }
  return { url: '/nodes/' + id + '/file', body: { path: item.path } };
}
