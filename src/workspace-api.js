const validWorkspace = /^[a-z\d-]+$/i;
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
export const workspaceId = search ? workspaceFromSearch(search) : lastWorkspace();

export function workspaceAPIPath(path) {
  if (!workspaceId) throw new Error('Сначала открой папку.');
  const prefix = workspaceId === 'default' ? '/api' : '/api/workspaces/' + workspaceId;
  return prefix + path;
}

export function workspacePageURL(id) {
  if (!id || !validWorkspace.test(id)) return '/';
  return '/?' + new URLSearchParams({ workspace: id });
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
