import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import '@fontsource-variable/inter';
import '@xyflow/react/dist/style.css';
import './styles.css';
import App from './App.jsx';
import { workspaceId } from './workspace-api.js';
import { restoreWorkspaceSession } from './workspace-session.js';

restoreWorkspaceSession(workspaceId).catch(() => undefined).then(savedWorkspace => {
  createRoot(document.getElementById('root')).render(
    <ReactFlowProvider>
      <App savedWorkspace={savedWorkspace} />
    </ReactFlowProvider>,
  );
});
