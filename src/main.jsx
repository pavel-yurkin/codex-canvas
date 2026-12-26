import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@xyflow/react/dist/style.css';
import './styles.css';
import WorkspaceStart from './WorkspaceStart.jsx';
import { readAppearance } from './appearance.js';
import './themes.css';
import { workspaceCatalog, workspaceId } from './workspace-api.js';
import { restoreWorkspaceSession } from './workspace-session.js';
import { api } from './board.js';

document.documentElement.dataset.theme = readAppearance().theme.id;
const root = createRoot(document.getElementById('root'));

async function start() {
  let workspaces;
  root.render(<div className="workspace-loading" role="status">{workspaceId ? 'Открываем папку…' : 'Загружаем папки…'}</div>);
  try {
    ({ workspaces } = await workspaceCatalog());
    if (workspaceId) {
      // Check the registry first. An old link must never create a missing folder.
      if (!workspaces.some(item => item.id === workspaceId)) throw new Error('Папка из ссылки недоступна. Выбери другую папку.');
      const [board, { default: App }] = await Promise.all([api('/board'), import('./App.jsx')]);
      // Restoring consumes the saved drafts, so wait for the folder to open.
      const savedWorkspace = await restoreWorkspaceSession(workspaceId).catch(() => undefined);
      root.render(<App initialBoard={board} initialWorkspaces={workspaces} savedWorkspace={savedWorkspace} />);
      return;
    }
  } catch (error) {
    root.render(<WorkspaceStart workspaces={workspaces} error={error.message} />);
    return;
  }
  root.render(<WorkspaceStart workspaces={workspaces} />);
}

start();
