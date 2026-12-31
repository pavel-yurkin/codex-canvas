import ConnectionHandles from './ConnectionHandles.jsx';
import { memo, useCallback, useRef } from 'react';
import { NodeResizer } from '@xyflow/react';
import { ArrowUpRight, FileText, Folder, Maximize2, MessageSquare, Minimize2, MoreHorizontal, PanelsTopLeft } from 'lucide-react';
import ArtifactPreview from './ArtifactPreview.jsx';
import { ChatContent, ChatRunActions, ChatWriterNotice, ForkChatButton, OpenCodexLink, RenameChatButton, useChatData } from './ChatPanel.jsx';
import { DirectoryEntryNode, ImageNode, LinkNode, MarkdownNode, StickyNode, WorkspaceNode } from './MediaNodes.jsx';
import { CanvasTitleBadge } from './CanvasTitles.jsx';
import { showsChatComposer } from './board.js';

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
  const chat = useChatData(data);
  return <ChatCard data={chat} selected={selected} />;
}

const ChatCard = memo(function ChatCard({ data, selected }) {
  const { node, expanded, narrow, large, resizeChat, linkStart, close, showDetails } = data;
  const inline = !expanded && showsChatComposer(node);
  const artifact = node.archived && node.artifactPath;
  const collapsed = !expanded && !inline && !artifact;
  const openLabel = artifact ? 'Открыть Markdown' : node.archived ? 'Открыть архив' : 'Открыть чат';
  const Icon = node.archived ? FileText : MessageSquare;
  const titleSize = expanded ? 13.5 : inline ? 15 : collapsed ? 16 : 14;
  const title = <strong data-canvas-title title={node.title}>{node.title}</strong>;
  const controls = <>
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
    ) : !data.placing && !data.writerLocked && (node.threadId && !node.archived ? (
      <OpenCodexLink node={node} openInCodex={data.openInCodex} className="card-more chat-open nodrag nopan" aria-label="Открыть в Codex">
        <span>Codex</span><ArrowUpRight size={15} aria-hidden="true" />
      </OpenCodexLink>
    ) : (
      <button className={`card-more nodrag nopan${node.archived ? '' : ' chat-open'}`} type="button" title={openLabel} aria-label={openLabel}
        onClick={event => {
          event.stopPropagation();
          if (artifact) data.openMarkdown(node.id);
          else data.open(node.id);
        }}>
        {node.archived ? <MoreHorizontal size={17} /> : <><span>Открыть чат</span><Maximize2 size={15} aria-hidden="true" /></>}
      </button>
    ))}
    {collapsed && <ChatWriterNotice data={data} />}
  </>;
  return (<>
    <article className={`chat-card${selected || linkStart ? ' chat-selected' : ''}${node.archived ? ' chat-archived' : ''}${expanded ? ' chat-expanded' : inline ? ' chat-inline' : artifact ? ' chat-archive-preview' : ' chat-collapsed'}`}
      aria-label={node.title} data-writer-locked={data.writerLocked || undefined}>
      <ConnectionHandles />
      <div className="chat-card-heading">
        {collapsed ? <>
          <div className="chat-title-fit" style={{ '--title-length': node.title.length || 1 }}>{title}</div>
          <div className="chat-card-tools">{controls}</div>
        </> : <>
          <span className="chat-card-icon"><Icon size={16} strokeWidth={2} /></span>
          {title}
          {controls}
        </>}
      </div>
      {!collapsed && <ChatWriterNotice data={data} />}
      {artifact ? <ArtifactPreview key={artifact + ':' + data.markdownRevision} id={node.id} openNote={data.openNote} /> : (expanded || inline) && (
        <ChatContent data={data} inline={inline} autoFocus={data.autoFocus} />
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
