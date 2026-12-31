import { useState } from 'react';
import { ChartNoAxesCombined, ChevronRight, Folder, FolderOpen, FolderPlus, LayoutDashboard, SquareTerminal } from 'lucide-react';
import Brand from './Brand.jsx';
import ThemeSwitcher, { useAppearance } from './ThemeSwitcher.jsx';
import ThemeScene from './ThemeScene.jsx';
import { useFolderActions } from './useFolderActions.jsx';
import { isWindows } from './platform.js';
import { workspaceCatalog, workspaceNavigationURL } from './workspace-api.js';
import { setFolderHidden, workspaceFolderTree } from './workspace-menu.js';
import './workspace-start.css';

function FolderArt() {
  return (
    <svg className="start-art" viewBox="0 0 174 104" aria-hidden="true" fill="none" strokeLinejoin="round">
      <g transform="rotate(-7 87 54)">
        <path d="M37 33Q37 25 45 25H69L80 34H126Q134 34 134 42V87H37Z" fill="var(--raised)" stroke="var(--line-active)" />
        <g transform="rotate(16 103 43)">
          <rect x="76" y="12" width="52" height="62" rx="7" fill="var(--ink)" />
          <path d="M87 25H109M87 33H117M87 41H102" stroke="var(--line-active)" strokeWidth="3" strokeLinecap="round" />
        </g>
        <path d="M32 54Q31 46 39 46H132Q140 46 139 54L135 84Q134 92 126 92H45Q37 92 36 84Z" fill="var(--accent)" />
        <path d="M35 52H137" stroke="white" opacity=".4" strokeWidth="2" />
        <path d="M74 68H97" stroke="var(--accent-ink)" strokeWidth="4" strokeLinecap="round" opacity=".7" />
      </g>
      <g transform="rotate(9 131 68)">
        <path d="M114 57Q114 49 122 49H145Q153 49 153 57V71Q153 79 145 79H129L118 87V78Q114 76 114 71Z" fill="var(--secondary)" stroke="var(--panel)" strokeWidth="3" />
        <path d="M126 64H126.1M133 64H133.1M140 64H140.1" stroke="var(--accent-ink)" strokeWidth="3.7" strokeLinecap="round" />
      </g>
      <path d="M21 13Q23 24 33 25Q23 27 21 37Q19 27 9 25Q19 23 21 13Z" fill="var(--accent)" />
      <path d="M151 20L153 26L159 28L153 30L151 36L149 30L143 28L149 26Z" fill="var(--secondary)" />
    </svg>
  );
}

function openWorkspace(id) {
  setFolderHidden(id, false);
  window.location.replace(workspaceNavigationURL(id));
}

async function openFolder(input) {
  const { workspace } = await workspaceCatalog(input);
  openWorkspace(workspace.id);
}

export default function WorkspaceStart({ workspaces = [], error }) {
  const appearance = useAppearance();
  const [folderError, setFolderError] = useState('');
  const { form, title, showForm, chooseFolder, nativePicker, creating } = useFolderActions({
    onOpenFolder: path => openFolder({ path }),
    onCreate: (title, template) => openFolder({ title, template }),
  });
  const { rows: folders } = workspaceFolderTree(workspaces);

  return (
    <div className="app">
      <header className="app-header start-header">
        <Brand />
        <ThemeSwitcher {...appearance} />
      </header>
      <main className="workspace-start" onKeyDown={event => {
        if (form && event.key === 'Escape') showForm(null);
      }}>
        <ThemeScene theme={appearance.theme.id} paused={appearance.paused || appearance.reduced} />
        <div className="start-scroll">
          <section className="start-panel" aria-labelledby="start-title">
            <FolderArt />
            <h1 id="start-title">{title ?? 'Выбери рабочую папку'}</h1>
            {form ?? <>
              <p className="start-description">Рисуй на канвасе, связывай заметки и обсуждай файлы с Codex.</p>
              {error && <div className="start-error" role="alert">
                {error} <button type="button" onClick={() => window.location.reload()}>Повторить</button>
              </div>}
              {folderError && <p className="start-error" role="alert">{folderError}</p>}
              <div className="start-actions">
                <button className="button primary" type="button" disabled={creating} onClick={chooseFolder}>
                  <FolderOpen size={18} /> {creating ? 'Выбор папки…' : 'Открыть папку'}
                </button>
                <button className="button outline" type="button" disabled={creating} onClick={() => showForm('create')}>
                  <FolderPlus size={17} /> Новая папка
                </button>
              </div>
              <div className="start-links">
                {nativePicker && <button type="button" disabled={creating && !isWindows} onClick={() => showForm('folder')}>
                  <SquareTerminal size={14} /> Ввести путь
                </button>}
                <button type="button" disabled={creating} onClick={() => showForm('analytics')}>
                  <ChartNoAxesCombined size={14} /> Пример аналитики
                </button>
              </div>
              {folders.length > 0 && <nav className="start-folders" aria-label="Мои папки">
                <h2>Мои папки</h2>
                <ul>
                  {folders.map(({ id, workspace: folder, depth }) => {
                    const Icon = depth ? Folder : LayoutDashboard;
                    return <li key={id} aria-level={depth + 1} style={{ paddingInlineStart: Math.min(depth, 7) * 16 }}>
                      <button type="button" disabled={creating} title={folder.root} onClick={() => {
                        if (folder.id) openWorkspace(folder.id);
                        else openFolder({ path: folder.root }).catch(problem => setFolderError(problem.message));
                      }}>
                        <Icon size={17} aria-hidden="true" />
                        <span>{folder.title}</span>
                        <ChevronRight size={15} aria-hidden="true" />
                      </button>
                    </li>;
                  })}
                </ul>
              </nav>}
            </>}
          </section>
        </div>
      </main>
    </div>
  );
}
