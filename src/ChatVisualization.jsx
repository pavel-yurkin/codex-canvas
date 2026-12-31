import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChartNoAxesCombined, Expand, X } from 'lucide-react';
import { workspaceAPIPath } from './workspace-api.js';
import './chat-visualization.css';

export default function ChatVisualization({ chatId, path, streaming, workspace }) {
  const dialog = useRef(null);
  const [opened, setOpened] = useState(null);
  const visible = path && opened === path;
  useLayoutEffect(() => {
    if (visible) dialog.current.showModal();
  }, [visible]);

  if (streaming) return <span>Визуализация будет доступна после ответа.</span>;
  if (!path) return <span>Визуализация недоступна</span>;
  const name = path.split(/[\\/]/u).pop();
  const url = workspaceAPIPath('/chat/' + encodeURIComponent(chatId) + '/visualization?' + new URLSearchParams({ path }), workspace);
  return (
    <>
      <button type="button" className="chat-visualization" aria-haspopup="dialog"
        onClick={event => { event.stopPropagation(); setOpened(path); }}>
        <ChartNoAxesCombined size={21} />
        <span>Открыть визуализацию<small>{name}</small></span>
        <Expand size={16} />
      </button>
      {visible && createPortal(
        <dialog ref={dialog} className="chat-visualization-dialog" aria-label={name}
          onClose={() => setOpened(null)} onClick={event => event.stopPropagation()}>
          <header>
            <ChartNoAxesCombined size={18} />
            <strong title={path}>{name}</strong>
            <button type="button" className="icon-btn" aria-label="Закрыть визуализацию"
              onClick={() => dialog.current.close()}><X size={18} /></button>
          </header>
          <iframe title={name} sandbox="allow-scripts" referrerPolicy="no-referrer" src={url} />
        </dialog>, document.body,
      )}
    </>
  );
}
