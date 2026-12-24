import { createContext, memo, useCallback, useContext, useRef } from 'react';
import { Handle, NodeResizer, Position, useStore } from '@xyflow/react';
import { ArrowUpRight, File, FileOutput, FileText, Folder, Link2, LoaderCircle, Maximize2, MessageSquare, Minimize2, MoreHorizontal, StickyNote } from 'lucide-react';
import ArtifactPreview from './ArtifactPreview.jsx';
import ChatImage, { canvasImagePath } from './ChatImage.jsx';
import ChatTranscript, { ChatPreview, ExampleDialogue } from './ChatTranscript.jsx';
import { DirectoryEntryNode, ImageNode, MarkdownNode, StickyNode, WorkspaceNode } from './MediaNodes.jsx';
import { showsChatComposer } from './board.js';
import MessageEditor from './MessageEditor.jsx';
import RunApprovals from './RunApprovals.jsx';
import RunOptions from './RunOptions.jsx';
import RunQuestions from './RunQuestions.jsx';
import './chat-example.css';

export const ChatDraftsContext = createContext(null);

export function FrameNode({ data, selected }) {
  const { node, target, linkStart } = data;
  return (
    <section className={`frame frame-tone-${node.depth % 3}${target ? ' frame-target' : ''}${selected || linkStart ? ' frame-selected' : ''}`}>
      <Handle type="target" id="in" position={Position.Left} className="frame-link-handle" />
      <Handle type="source" id="out" position={Position.Right} className="frame-link-handle" />
      <div className="frame-heading">
        <Folder size={17} strokeWidth={1.8} />
        <span>{node.title}</span>
        <span className="frame-count">{data.childCount}</span>
      </div>
    </section>
  );
}

const contextIcons = { frame: Folder, folder: Folder, file: File, chat: MessageSquare, markdown: FileText, sticky: StickyNote };

function ChatContext({ sources }) {
  if (!sources.length) return null;
  return (
    <details className="chat-context nodrag nopan">
      <summary title="Содержимое входящих связей передаётся Codex с каждым новым сообщением">
        <Link2 size={14} aria-hidden="true" /><strong>Контекст · {sources.length}</strong>
        <span>{sources.map(source => source.title).join(', ')}</span>
      </summary>
      <ul className="nowheel">
        {sources.map(source => {
          const Icon = source.archived ? FileText : contextIcons[source.kind] ?? File;
          return (
            <li key={source.id} title={source.path}>
              {source.kind === 'image'
                ? <ChatImage src={canvasImagePath('nodes', source.id)} alt={source.title} />
                : <Icon size={14} aria-hidden="true" />}
              {source.title}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function exampleForChat(node) {
  const example = node.exampleDialogue;
  if (!example || node.messages?.length || node.threadId || node.archived || node.deferredHistory) return null;
  return [example.question, example.answer, example.detail].every(text => typeof text === 'string' && text.trim())
    ? example : null;
}

export function ChatNode({ data, selected }) {
  const { node, run, historyStatus, loadHistory, expanded, narrow, large, resizeChat, linkStart, send, stop, decideApproval, answerQuestion, convert, close, showDetails, contextSources = [] } = data;
  const { drafts, changeDraft, files, changeFiles, options, changeOptions } = useContext(ChatDraftsContext);
  const draft = drafts[node.id] || '';
  const attachments = files[node.id] || [];
  const settings = options[node.id] ?? node.runDefaults;
  const lastMessage = node.messages?.at(-1);
  const example = !run && exampleForChat(node);
  const inline = !expanded && showsChatComposer(node);
  const openChat = () => data.open(node.id);
  const distant = useStore(state => state.transform[2] < (example ? 0.48 : 0.55));
  const promptTemplate = typeof node.promptTemplate === 'string' ? node.promptTemplate.trim() : '';
  const preview = lastMessage?.text || node.preview || example?.answer || (!lastMessage ? promptTemplate : '');
  const latest = preview.replace(/[#*_`]/g, '').replace(/\s+/g, ' ');
  const artifact = node.archived && node.artifactPath;
  const converting = run?.kind === 'convert';
  const status = example ? (draft ? 'Пример · есть черновик' : 'Пример диалога')
    : converting ? 'Конвертация' : run ? 'Ответ в процессе' : node.archived ? 'В архиве'
      : draft ? 'Есть черновик' : node.deferredHistory ? 'Чат Codex'
        : lastMessage?.role === 'assistant' ? 'Готово' : lastMessage ? 'Без ответа' : 'Новый чат';
  const openLabel = artifact ? 'Открыть Markdown' : node.archived ? 'Открыть архив' : 'Открыть чат';
  const Icon = node.archived ? FileText : MessageSquare;
  return (
    <article className={`chat-card${selected || linkStart ? ' chat-selected' : ''}${node.archived ? ' chat-archived' : ''}${expanded ? ' chat-expanded' : inline ? ' chat-inline' : artifact ? ' chat-archive-preview' : distant && !selected ? ' chat-distant' : ''}`}
      aria-label={node.title} data-example={example && !expanded ? true : undefined}>
      <Handle type="target" id="in" position={Position.Left} />
      <Handle type="source" id="out" position={Position.Right} />
      <div className="chat-card-heading">
        <span className="chat-card-icon"><Icon size={16} strokeWidth={2} /></span>
        <strong>{node.title}</strong>
        {expanded ? (
          <div className="chat-header-actions nodrag nopan">
            {!node.archived && <RunOptions options={settings} onChange={value => changeOptions(node.id, value)} disabled={Boolean(run)} />}
            {!artifact && (
              <button className="button outline chat-convert" type="button" disabled={Boolean(run) || !node.messages?.length}
                title={!node.messages?.length ? 'Сначала отправь сообщение' : 'Сжать переписку и сохранить итог'}
                aria-label={converting ? 'Сжимаем контекст' : 'Конвертировать в .md'}
                onClick={event => { event.stopPropagation(); convert(node.id); }}>
                {converting ? <LoaderCircle size={14} className="conversion-spinner" /> : <FileOutput size={14} />}
                {narrow || !large ? '.md' : converting ? 'Сжимаем контекст…' : 'Конвертировать в .md'}
              </button>
            )}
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
            {node.archived ? <MoreHorizontal size={17} /> : <>{inline ? 'Открыть чат' : 'Codex'}<ArrowUpRight size={15} /></>}
          </button>
        )}
      </div>
      {artifact ? <ArtifactPreview key={artifact + ':' + data.markdownRevision} id={node.id} openNote={data.openNote} /> : expanded && node.deferredHistory ? (
        <div className="chat-history-placeholder nodrag nopan" role="status" onClick={event => event.stopPropagation()}>
          {historyStatus?.status === 'error' ? (
            <><p>{historyStatus.error || 'Не удалось прочитать историю чата.'}</p>
              <button type="button" className="button outline" onClick={() => loadHistory(node.id)}>Повторить</button></>
          ) : <><LoaderCircle size={18} className="conversion-spinner" aria-hidden="true" /><span>Загружаем историю чата…</span></>}
        </div>
      ) : expanded || inline ? (
        <div className="chat-content" inert={inline && data.placing || undefined} onClick={event => event.stopPropagation()}>
          {expanded && !node.archived && <ChatContext sources={contextSources} />}
          {inline ? <ChatPreview node={node} run={run} example={example} /> : example
            ? <ExampleDialogue example={example} sources={contextSources} />
            : <ChatTranscript node={node} run={run} activity={data.activity} />}
          {expanded && <RunApprovals requests={run?.approvals} decide={(id, decision) => decideApproval(node.id, id, decision)} />}
          {expanded && <RunQuestions requests={run?.questions} answer={(id, answers) => answerQuestion(node.id, id, answers)} />}
          {!node.archived && (
            <MessageEditor
              chatId={node.id}
              promptTemplate={promptTemplate}
              value={draft}
              onChange={value => changeDraft(node.id, value)}
              files={attachments}
              onFiles={value => changeFiles(node.id, value)}
              onSend={text => {
                if (inline) openChat();
                send(node.id, text, draft, attachments, settings);
              }}
              busy={Boolean(run)}
              onStop={run?.kind === 'chat' ? () => stop(node.id) : undefined}
              stopping={run?.stopping}
              autoFocus={expanded}
              onExpand={inline ? openChat : undefined}
              contextCount={contextSources.length}
              label={inline ? 'Сообщение Codex · ' + node.title : 'Сообщение Codex'}
            />
          )}
        </div>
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
  );
}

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
        <NodeResizer isVisible={selected && !data.placing && !data.expanded}
          handleClassName="canvas-resize-handle" lineClassName="canvas-resize-line"
          minWidth={minWidth} minHeight={archive ? 220 : minHeight}
          onResize={resize} onResizeEnd={resizeEnd} />
      </>
    );
  }, sameCardContent);
}

export const nodeTypes = {
  frame: resizableCard(FrameNode, 270, 155),
  chat: resizableCard(ChatNode, 200, 105),
  sticky: resizableCard(StickyNode, 160, 105),
  image: resizableCard(ImageNode, 140, 110),
  markdown: resizableCard(MarkdownNode, 180, 140),
  folder: resizableCard(DirectoryEntryNode, 150, 85),
  file: resizableCard(DirectoryEntryNode, 150, 85),
  workspace: resizableCard(WorkspaceNode, 190, 60),
};
