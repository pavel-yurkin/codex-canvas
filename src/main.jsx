import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@xyflow/react/dist/style.css';
import './styles.css';
import WorkspaceStart from './WorkspaceStart.jsx';
import { PinnedItemProvider } from './PinnedItem.jsx';
import { readAppearance } from './appearance.js';
import './themes.css';
import { lastWorkspace, rememberWorkspace, workspaceCatalog, workspaceId, workspacePageURL } from './workspace-api.js';
import { restoreWorkspaceSession } from './workspace-session.js';
import { api } from './board.js';

document.documentElement.dataset.theme = readAppearance().theme.id;
const root = createRoot(document.getElementById('root'));

function render(content, workspaces) {
  root.render(<PinnedItemProvider workspaces={workspaces}>{content}</PinnedItemProvider>);
}

async function start() {
  let workspaces;
  render(<div className="workspace-loading" role="status">{workspaceId ? 'Открываем папку…' : 'Загружаем папки…'}</div>);
  try {
    ({ workspaces } = await workspaceCatalog());
    if (workspaceId) {
      // Check the registry first. An old link must never create a missing folder.
      const resume = !location.search;
      if (!workspaces.some(item => item.id === workspaceId)) {
        if (resume && lastWorkspace() === workspaceId) rememberWorkspace(null);
        throw new Error(resume ? 'Последняя папка недоступна. Выбери другую папку.'
          : 'Папка из ссылки недоступна. Выбери другую папку.');
      }
      const [board, { default: App }] = await Promise.all([api('/board'), import('./App.jsx')]);
      if (resume) history.replaceState(null, '', workspacePageURL(workspaceId));
      rememberWorkspace(workspaceId);
      // Restoring consumes the saved drafts, so wait for the folder to open.
      const savedWorkspace = await restoreWorkspaceSession(workspaceId).catch(() => undefined);
      render(<App initialBoard={board} initialWorkspaces={workspaces} savedWorkspace={savedWorkspace} />, workspaces);
      return;
    }
  } catch (error) {
    render(<WorkspaceStart workspaces={workspaces} error={error.message} />, workspaces);
    return;
  }
  render(<WorkspaceStart workspaces={workspaces} />, workspaces);
}

start();
