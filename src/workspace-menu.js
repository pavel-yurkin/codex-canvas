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
  const byId = new Map(workspaces.map(item => [item.id, item]));
  const ancestors = new Set();
  for (let item = active; item && !ancestors.has(item.id); item = byId.get(item.parentWorkspaceId)) {
    ancestors.add(item.id);
  }
  const items = workspaces.filter(item =>
    item.id !== 'default' || ancestors.has('default'));
  // Up and the current folder still refer to the full tree. Show children
  // of a hidden parent as roots rather than hiding a whole subtree.
  const allRows = workspaceRows(items);
  const parent = allRows.find(row => row.workspace.id === activeId)?.parent;
  const hidden = items.filter(item => hiddenIds.has(item.id));
  const rows = hidden.length ? workspaceRows(items.filter(item => !hiddenIds.has(item.id))) : allRows;
  return { active, parent, rows, hidden };
}

const folderKey = workspace => workspace.root?.normalize('NFC') ?? workspace.id;

function joinedFolder(root, path) {
  const separator = root.includes('\\') ? '\\' : '/';
  return root + (root.endsWith(separator) ? '' : separator) + path.replaceAll('/', separator);
}

export function workspaceFolderTree(workspaces, activeId, hiddenIds = new Set(), discovered = new Map()) {
  const { rows } = workspaceMenu(workspaces, activeId, new Set());
  const folders = new Map();
  function add(workspace, parentId, scope, path = '') {
    const id = folderKey(workspace);
    folders.set(id, { id, parentWorkspaceId: parentId, workspace, scope, path });
    return id;
  }

  for (const { workspace, parent } of rows) {
    let parentId = parent && folderKey(parent);
    if (parent?.root && workspace.pathFromParent && parent.id === workspace.parentWorkspaceId) {
      const segments = workspace.pathFromParent.split('/').slice(0, -1);
      let path = '';
      for (const title of segments) {
        path += (path ? '/' : '') + title;
        const folder = { title, root: joinedFolder(parent.root, path) };
        const id = folderKey(folder);
        if (!folders.has(id)) add(folder, parentId, parent.id, path);
        parentId = id;
      }
    }
    add(workspace, parentId, workspace.id);
  }

  for (const [id, children] of discovered) {
    const parent = folders.get(id);
    if (!parent || !children) continue;
    for (const folder of children) {
      if (!folders.has(folderKey(folder))) add(folder, id, parent.scope, folder.path);
    }
  }

  const shown = workspaceRows([...folders.values()].filter(item => !hiddenIds.has(item.scope)));
  const activeBranch = new Set();
  const byId = new Map(shown.map(row => [row.workspace.id, row]));
  let active = activeId && [...folders.values()].find(item => item.workspace.id === activeId);
  while (active && !byId.has(active.id)) active = folders.get(active.parentWorkspaceId);
  const current = active && byId.get(active.id);
  let main;
  for (let row = current; row; row = byId.get(row.parent?.id)) {
    activeBranch.add(row.workspace.id);
    main = row.workspace.id;
  }
  const branch = new Set(shown.map(row => row.parent?.id).filter(Boolean));
  let root;
  const entries = shown.map(row => {
    if (!row.parent) root = row.workspace.id;
    return { ...row.workspace, depth: row.depth, parentId: row.parent?.id, root, hasChildren: branch.has(row.workspace.id) };
  });
  const mainRow = entries.find(row => row.id === main);
  return {
    mainRow, activeBranch,
    rows: mainRow ? [...entries.filter(row => row.root === main), ...entries.filter(row => row.root !== main)] : entries,
  };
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
