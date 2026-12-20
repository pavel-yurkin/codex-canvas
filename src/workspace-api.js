const defaultWorkspace = 'default';
const validWorkspace = /^[a-z\d-]+$/i;

function workspaceOrDefault(id) {
  return typeof id === 'string' && validWorkspace.test(id) ? id : defaultWorkspace;
}

const query = new URLSearchParams(globalThis.location?.search);
export const workspaceId = workspaceOrDefault(query.get('workspace'));

export function workspaceAPIPath(path) {
  const prefix = workspaceId === defaultWorkspace ? '/api' : '/api/workspaces/' + workspaceId;
  return prefix + path;
}

export function workspacePageURL(id) {
  const query = new URLSearchParams({ workspace: workspaceOrDefault(id) });
  return '/?' + query;
}
