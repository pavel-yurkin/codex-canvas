export const hiddenFoldersKey = 'orbiwise-hidden-workspace-ids';
let sessionOnly;

export function readHiddenFolders() {
  if (sessionOnly) return sessionOnly;
  try {
    const ids = JSON.parse(localStorage.getItem(hiddenFoldersKey));
    if (Array.isArray(ids)) return new Set(ids.filter(id => typeof id === 'string'));
  } catch { /* Storage may be disabled or damaged. */ }
  return new Set();
}

export function setFolderHidden(id, hidden) {
  const ids = new Set(readHiddenFolders());
  if (ids.has(id) === hidden) return ids;
  if (hidden) ids.add(id);
  else ids.delete(id);
  try {
    localStorage.setItem(hiddenFoldersKey, JSON.stringify([...ids]));
    sessionOnly = undefined;
  } catch {
    sessionOnly = ids;
  }
  return ids;
}

export function workspaceMenu(workspaces, activeId, hiddenIds) {
  const active = workspaces.find(item => item.id === activeId);
  const items = workspaces.filter(item =>
    item.id !== 'default' || activeId === 'default' || active?.parentWorkspaceId === 'default');
  // Up and the current folder still refer to the full tree. Show children
  // of a hidden parent as roots rather than hiding a whole subtree.
  const allRows = workspaceRows(items);
  const parent = allRows.find(row => row.workspace.id === activeId)?.parent;
  const hidden = items.filter(item => hiddenIds.has(item.id));
  const rows = hidden.length ? workspaceRows(items.filter(item => !hiddenIds.has(item.id))) : allRows;
  return { active, parent, rows, hidden };
}

function workspaceRows(workspaces) {
  const remaining = new Map(workspaces.map(item => [item.id, item]));
  const children = new Map();
  for (const item of remaining.values()) {
    const parentId = item.id !== 'default' && remaining.has(item.parentWorkspaceId) ? item.parentWorkspaceId : null;
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(item);
  }

  const rows = [];
  function visit(root) {
    const pending = [{ workspace: root, depth: 0 }];
    while (pending.length) {
      const row = pending.pop();
      if (!remaining.delete(row.workspace.id)) continue;
      rows.push(row);
      const items = children.get(row.workspace.id) ?? [];
      for (let i = items.length - 1; i >= 0; i--) {
        pending.push({ workspace: items[i], parent: row.workspace, depth: row.depth + 1 });
      }
    }
  }

  for (const root of children.get(null) ?? []) visit(root);
  // A cycle has no root. Break one link so the boards remain reachable without a loop in Up.
  for (const item of remaining.values()) visit(item);
  return rows;
}
