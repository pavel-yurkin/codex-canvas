import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@xyflow/react/dist/style.css';
import './styles.css';
import WorkspaceStart from './WorkspaceStart.jsx';
import { PinnedItemProvider } from './PinnedItem.jsx';
import { readAppearance } from './appearance.js';
import './themes.css';
import { lastWorkspace, rememberWorkspace, workspaceCatalog, workspaceId, workspaceNavigationURL,
  workspaceWindowFolder } from './workspace-api.js';
import { restoreWorkspaceSession } from './workspace-session.js';
import { initialWriterLocks } from './useWriterLocks.js';
import { api } from './board.js';

document.documentElement.dataset.theme = readAppearance(workspaceWindowFolder ? undefined : workspaceId).theme.id;
const root = createRoot(document.getElementById('root'));

function render(content, workspaces) {
  root.render(<PinnedItemProvider workspaces={workspaces}>{content}</PinnedItemProvider>);
}

async function openDiscoveredWorkspace(path) {
  const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')));
  const query = parent ? '?' + new URLSearchParams({ path: parent }) : '';
  const { folders } = await workspaceCatalog(undefined, '/' + encodeURIComponent(workspaceId) + '/folders' + query, 'GET');
  const folder = folders.find(item => item.path === path);
  if (!folder) throw new Error('Вложенная папка недоступна.');
  const id = folder.workspaceId ?? (await workspaceCatalog({ path: folder.root })).workspace.id;
  window.location.replace(workspaceNavigationURL(id));
}

async function start() {
  let workspaces;
  render(<div className="workspace-loading" role="status">{workspaceId ? 'Открываем папку…' : 'Загружаем папки…'}</div>);
  try {
    ({ workspaces } = await workspaceCatalog());
    if (workspaceId) {
      // Check the registry first. An old link must never create a missing folder.
      const resume = !location.search;
      const workspace = workspaces.find(item => item.id === workspaceId);
      if (!workspace) {
        if (resume && lastWorkspace() === workspaceId) rememberWorkspace(null);
        throw new Error(resume ? 'Последняя папка недоступна. Выбери другую папку.'
          : 'Папка из ссылки недоступна. Выбери другую папку.');
      }
      if (workspaceWindowFolder) {
        await openDiscoveredWorkspace(workspaceWindowFolder);
        return;
      }
      const [board, { default: App }] = await Promise.all([api('/board'), import('./App.jsx')]);
      if (resume) history.replaceState(null, '', workspaceNavigationURL(workspaceId));
      document.title = workspace.title ? `${workspace.title} — Orbiwise` : 'Orbiwise';
      rememberWorkspace(workspaceId);
      // Restoring consumes the saved drafts, so wait for the folder to open.
      const [savedWorkspace, writerStatus] = await Promise.all([
        restoreWorkspaceSession(workspaceId).catch(() => undefined),
        initialWriterLocks(board.nodes),
      ]);
      render(<App initialBoard={board} initialWorkspaces={workspaces} savedWorkspace={savedWorkspace}
        writerStatus={writerStatus} />, workspaces);
      return;
    }
  } catch (error) {
    render(<WorkspaceStart workspaces={workspaces} error={error.message} />, workspaces);
    return;
  }
  render(<WorkspaceStart workspaces={workspaces} />, workspaces);
}

start();
