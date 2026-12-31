import ConnectionHandles from './ConnectionHandles.jsx';
import { memo, useCallback, useContext, useMemo, useRef } from 'react';
import { NodeResizer, useStore } from '@xyflow/react';
import { ArrowUpRight, FileText, Folder, Link2, Maximize2, MessageSquare, Minimize2, MoreHorizontal, PanelsTopLeft } from 'lucide-react';
import ArtifactPreview from './ArtifactPreview.jsx';
import { ChatContent, ChatDraftsContext, ChatRunActions, ForkChatButton, RenameChatButton, exampleForChat, useChatData } from './ChatPanel.jsx';
import { ExampleDialogue } from './ChatTranscript.jsx';
import { DirectoryEntryNode, ImageNode, LinkNode, MarkdownNode, StickyNode, WorkspaceNode } from './MediaNodes.jsx';
import { CanvasTitleBadge } from './CanvasTitles.jsx';
import { showsChatComposer } from './board.js';
import { chatPreviewText } from './chat-markup.js';

export function FrameNode({ data, selected }) {
  const { node, target, linkStart } = data;
  return (<>
    <section className={`frame frame-tone-${node.depth % 3}${target ? ' frame-target' : ''}${selected || linkStart ? ' frame-selected' : ''}`}>
      <ConnectionHandles frame />
      <div className="frame-heading">
        <Folder size={17} strokeWidth={1.8} />
        <span data-canvas-title>{node.title}</span>
        <span className="frame-count">{data.childCount}</span>
      </div>
    </section>
    <CanvasTitleBadge title={node.title} />
  </>);
}

export function ChatNode({ data, selected }) {
  const { drafts } = useContext(ChatDraftsContext);
  const chat = useChatData(data);
  return <ChatCard data={chat} selected={selected} draft={Boolean(drafts[data.node.id])} />;
}

const ChatCard = memo(function ChatCard({ data, selected, draft }) {
  const { node, run, expanded, narrow, large, resizeChat, linkStart, close, showDetails, contextSources = [] } = data;
  const lastMessage = node.messages?.at(-1);
  const example = !run && exampleForChat(node);
  const inline = !expanded && showsChatComposer(node);
  const distant = useStore(state => state.transform[2] < (example ? 0.48 : 0.55));
  const promptTemplate = typeof node.promptTemplate === 'string' ? node.promptTemplate.trim() : '';
  const preview = lastMessage?.text || node.preview || example?.answer || (!lastMessage ? promptTemplate : '');
  const latest = useMemo(() => chatPreviewText(preview).replace(/[#*_`]/g, '').replace(/\s+/g, ' '), [preview]);
  const artifact = node.archived && node.artifactPath;
  const converting = run?.kind === 'convert';
  const status = example ? (draft ? 'Пример · есть черновик' : 'Пример диалога')
    : converting ? 'Конвертация' : run?.kind === 'fork' ? 'Создаём копию' : run ? 'Ответ в процессе' : node.archived ? 'В архиве'
      : draft ? 'Есть черновик' : node.deferredHistory ? 'Чат Codex'
        : lastMessage?.role === 'assistant' ? 'Готово' : lastMessage ? 'Без ответа' : 'Новый чат';
  const openLabel = artifact ? 'Открыть Markdown' : node.archived ? 'Открыть архив' : 'Открыть чат';
  const Icon = node.archived ? FileText : MessageSquare;
  const titleSize = expanded ? 13.5 : inline ? 15 : 14;
  return (<>
    <article className={`chat-card${selected || linkStart ? ' chat-selected' : ''}${node.archived ? ' chat-archived' : ''}${expanded ? ' chat-expanded' : inline ? ' chat-inline' : artifact ? ' chat-archive-preview' : distant && !selected ? ' chat-distant' : ''}`}
      aria-label={node.title} data-example={example && !expanded ? true : undefined}>
      <ConnectionHandles />
      <div className="chat-card-heading">
        <span className="chat-card-icon"><Icon size={16} strokeWidth={2} /></span>
        <strong data-canvas-title title={node.title}>{node.title}</strong>
        <RenameChatButton data={data} />
        {!data.placing && <ForkChatButton data={data} />}
        {!artifact && !data.placing && (
          <button className="card-more chat-to-tab nodrag nopan" type="button" title="Открыть в отдельной вкладке"
            aria-label="Открыть чат в отдельной вкладке"
            onClick={event => { event.stopPropagation(); data.openTab(node.id); }}>
            <PanelsTopLeft size={16} aria-hidden="true" />
            {((expanded && !narrow) || (inline && node.width >= 400)) && <span>Во вкладке</span>}
          </button>
        )}
        {expanded ? (
          <div className="chat-header-actions nodrag nopan">
            <ChatRunActions data={data} compact={narrow || !large} />
            <button className="card-more chat-details-button" type="button" title="Свойства чата" aria-label="Свойства чата"
              onClick={event => { event.stopPropagation(); showDetails(node.id); }}>
              <MoreHorizontal size={17} />
            </button>
            <button className="card-more" type="button" aria-label={large ? 'Уменьшить карточку' : 'Увеличить карточку'}
              title={large ? 'Уменьшить карточку' : 'Увеличить карточку'} aria-pressed={large}
              onClick={event => { event.stopPropagation(); resizeChat(node.id); }}>
              <Maximize2 size={14} />
            </button>
            <button className="card-more" type="button" title="Свернуть чат" aria-label="Свернуть чат"
              onClick={event => { event.stopPropagation(); close(); }}>
              <Minimize2 size={15} />
            </button>
          </div>
        ) : !data.placing && (
          <button className={`card-more nodrag${node.archived ? '' : ' chat-open'}`} type="button" title={openLabel} aria-label={openLabel}
            onClick={event => {
              event.stopPropagation();
              if (artifact) data.openMarkdown(node.id);
              else data.open(node.id);
            }}>
            {node.archived ? <MoreHorizontal size={17} /> : <><span>{inline ? 'Открыть чат' : 'Codex'}</span><ArrowUpRight size={15} /></>}
          </button>
        )}
      </div>
      {artifact ? <ArtifactPreview key={artifact + ':' + data.markdownRevision} id={node.id} openNote={data.openNote} /> : expanded || inline ? (
        <ChatContent data={data} inline={inline} autoFocus={data.autoFocus} />
      ) : (
        <>
          {example && node.height >= 136 ? (
            <ExampleDialogue example={example} compact />
          ) : (
            <p>{run ? run.status : latest || (node.deferredHistory ? 'Открой чат, чтобы продолжить переписку' : node.archived ? 'Архив Markdown' : 'Новый чат')}</p>
          )}
          <div className="card-meta">
            <span className={run ? 'card-dot running' : 'card-dot'} />
            <span className="card-status">{status}</span>
            {!node.archived && contextSources.length > 0 && <span className="card-context-count" title={contextSources.map(source => source.title).join(', ')}>
              <Link2 size={12} aria-hidden="true" />Контекст · {contextSources.length}
            </span>}
          </div>
        </>
      )}
    </article>
    <CanvasTitleBadge title={node.title} size={titleSize} />
  </>);
});

// React Flow positions the wrapper. Cursor movement alone need not render a card's content.
function sameCardContent(previous, next) {
  return previous.data === next.data && previous.selected === next.selected;
}

function resizableCard(Card, minWidth, minHeight) {
  return memo(function ResizableCard({ data, selected }) {
    const callbacks = useRef(data);
    callbacks.current = data;
    const id = data.node.id;
    const resize = useCallback((_, rect) => callbacks.current.resize(id, rect), [id]);
    const resizeEnd = useCallback((_, rect) => callbacks.current.resizeEnd(id, rect), [id]);
    const archive = data.node.archived && data.node.artifactPath;
    return (
      <>
        <Card data={data} selected={selected} />
        {selected && !data.placing && !data.expanded && <NodeResizer
          handleClassName="canvas-resize-handle" lineClassName="canvas-resize-line"
          minWidth={minWidth} minHeight={archive ? 220 : minHeight}
          onResize={resize} onResizeEnd={resizeEnd} />}
      </>
    );
  }, sameCardContent);
}

export const nodeTypes = {
  frame: resizableCard(FrameNode, 270, 155),
  chat: resizableCard(ChatNode, 200, 105),
  sticky: resizableCard(StickyNode, 160, 105),
  image: resizableCard(ImageNode, 140, 110),
  link: resizableCard(LinkNode, 185, 112),
  markdown: resizableCard(MarkdownNode, 180, 140),
  folder: resizableCard(DirectoryEntryNode, 150, 85),
  file: resizableCard(DirectoryEntryNode, 150, 85),
  workspace: resizableCard(WorkspaceNode, 190, 60),
};
