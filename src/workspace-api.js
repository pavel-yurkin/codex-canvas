const validWorkspace = /^[a-z\d-]+$/i;

export function workspaceFromSearch(search) {
  const id = new URLSearchParams(search).get('workspace');
  return id && validWorkspace.test(id) ? id : null;
}

export const workspaceId = workspaceFromSearch(globalThis.location?.search);

export function workspaceAPIPath(path) {
  if (!workspaceId) throw new Error('Сначала открой папку.');
  const prefix = workspaceId === 'default' ? '/api' : '/api/workspaces/' + workspaceId;
  return prefix + path;
}

export function workspacePageURL(id) {
  if (!id || !validWorkspace.test(id)) return '/';
  return '/?' + new URLSearchParams({ workspace: id });
}

export async function workspaceCatalog(input, action = '', method = 'POST') {
  const response = await fetch('/api/workspaces' + action, input === undefined ? undefined : {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Не удалось открыть список папок.');
  return result;
}
