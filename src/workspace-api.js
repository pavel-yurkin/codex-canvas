const validWorkspace = /^[a-z\d-]+$/i;
const validNode = /^[\w-]{1,128}$/;
const lastWorkspaceKey = 'orbiwise-last-workspace';
const canvasFolderTrailKey = 'orbiwise-canvas-folder-trail';

export function workspaceFromSearch(search) {
  const id = new URLSearchParams(search).get('workspace');
  return id && validWorkspace.test(id) ? id : null;
}

export function lastWorkspace() {
  try {
    const id = localStorage.getItem(lastWorkspaceKey);
    if (id && validWorkspace.test(id)) return id;
  } catch { /* The picker still works without local storage. */ }
  return null;
}

export function rememberWorkspace(id) {
  if (independentWorkspaceWindow) return;
  try {
    if (id && validWorkspace.test(id)) localStorage.setItem(lastWorkspaceKey, id);
    else localStorage.removeItem(lastWorkspaceKey);
  } catch { /* Keep the current folder open in this window. */ }
}

export function readCanvasFolderTrail(id) {
  try {
    const trail = JSON.parse(sessionStorage.getItem(canvasFolderTrailKey));
    if (trail?.id === id && Array.isArray(trail.previous)) {
      return trail.previous.filter(item => typeof item === 'string' && validWorkspace.test(item));
    }
  } catch { /* The folder switcher still works without session storage. */ }
  return [];
}

export function saveCanvasFolderTrail(id, previous) {
  try {
    if (id && previous.length) sessionStorage.setItem(canvasFolderTrailKey, JSON.stringify({ id, previous }));
    else sessionStorage.removeItem(canvasFolderTrailKey);
  } catch { /* The folder switcher still works without session storage. */ }
}

// Only the bare start URL can resume a session. Never silently substitute
// another folder for an invalid link or an explicit request for the picker.
const search = globalThis.location?.search;
const windowParameters = new URLSearchParams(search);
export const independentWorkspaceWindow = windowParameters.get('window') === 'workspace';
export const workspaceWindowFolder = independentWorkspaceWindow ? windowParameters.get('folder') : null;
export const workspaceId = search ? workspaceFromSearch(search) : lastWorkspace();

export function workspaceAPIPath(path, id = workspaceId) {
  if (!id || !validWorkspace.test(id)) throw new Error('Сначала открой папку.');
  const prefix = id === 'default' ? '/api' : '/api/workspaces/' + id;
  return prefix + path;
}

export function workspacePageURL(id, nodeId) {
  if (!id || !validWorkspace.test(id)) return '/';
  const query = new URLSearchParams({ workspace: id });
  if (nodeId && validNode.test(nodeId)) query.set('locate', nodeId);
  return '/?' + query;
}

export function workspaceWindowURL(id, folderPath) {
  if (id == null && !folderPath) return '/?window=workspace';
  if (!id || !validWorkspace.test(id)) return null;
  const query = new URLSearchParams({ workspace: id, window: 'workspace' });
  if (folderPath) query.set('folder', folderPath);
  return '/?' + query;
}

export function workspaceNavigationURL(id, nodeId) {
  const url = workspacePageURL(id, nodeId);
  if (!independentWorkspaceWindow) return url;
  return url + (url.includes('?') ? '&' : '?') + 'window=workspace';
}

export function workspaceLocateId(search) {
  const id = new URLSearchParams(search).get('locate');
  return id && validNode.test(id) ? id : null;
}

export async function workspaceCatalog(input, action = '', method = 'POST', signal) {
  const response = await fetch('/api/workspaces' + action, input === undefined ? undefined : {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Не удалось открыть список папок.');
  return result;
}
