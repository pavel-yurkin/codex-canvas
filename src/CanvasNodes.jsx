import { createContext, memo, useContext } from 'react';
import { Handle, NodeResizer, Position, useStore } from '@xyflow/react';
import { File, FileOutput, FileText, Folder, Image, Link2, LoaderCircle, Maximize2, MessageSquare, Minimize2, MoreHorizontal, StickyNote } from 'lucide-react';
import ArtifactPreview from './ArtifactPreview.jsx';
import ChatTranscript from './ChatTranscript.jsx';
import { DirectoryEntryNode, ImageNode, MarkdownNode, StickyNode } from './MediaNodes.jsx';
import MessageEditor from './MessageEditor.jsx';
import RunApprovals from './RunApprovals.jsx';
import RunOptions from './RunOptions.jsx';
import RunQuestions from './RunQuestions.jsx';

export const ChatDraftsContext = createContext(null);

export function FrameNode({ data, selected }) {
  const { node, target, linkStart, resize, resizeEnd } = data;
  return (
    <section className={`frame frame-tone-${node.depth % 3}${target ? ' frame-target' : ''}${selected || linkStart ? ' frame-selected' : ''}`}>
      <Handle type="target" id="in" position={Position.Left} className="frame-link-handle" />
      <Handle type="source" id="out" position={Position.Right} className="frame-link-handle" />
      <NodeResizer
        isVisible={selected && !data.placing}
        minWidth={270}
        minHeight={155}
        onResize={(_, rect) => resize(node.id, rect)}
        onResizeEnd={(_, rect) => resizeEnd(node.id, rect)}
      />
      <div className="frame-heading">
        <Folder size={17} strokeWidth={1.8} />
        <span>{node.title}</span>
        <span className="frame-count">{data.childCount}</span>
      </div>
    </section>
  );
}

const contextIcons = { frame: Folder, folder: Folder, file: File, chat: MessageSquare, markdown: FileText, sticky: StickyNote, image: Image };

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
          return <li key={source.id} title={source.path}><Icon size={14} aria-hidden="true" />{source.title}</li>;
        })}
      </ul>
    </details>
  );
}

export function ChatNode({ data, selected }) {
  const { node, run, historyStatus, loadHistory, expanded, narrow, large, resizeChat, linkStart, send, stop, decideApproval, answerQuestion, convert, close, showDetails, contextSources = [] } = data;
  const { drafts, changeDraft, files, changeFiles, options, changeOptions } = useContext(ChatDraftsContext);
  const draft = drafts[node.id] || '';
  const attachments = files[node.id] || [];
  const settings = options[node.id] ?? node.runDefaults;
  const distant = useStore(state => state.transform[2] < 0.55);
  const lastMessage = node.messages?.at(-1);
  const latest = (lastMessage?.text || node.preview)?.replace(/[#*_`]/g, '').replace(/\s+/g, ' ');
  const artifact = node.archived && node.artifactPath;
  const converting = run?.kind === 'convert';
  const openLabel = artifact ? 'Открыть Markdown' : node.archived ? 'Открыть архив' : 'Открыть чат';
  const Icon = node.archived ? FileText : MessageSquare;
  return (
    <article className={`chat-card${selected || linkStart ? ' chat-selected' : ''}${node.archived ? ' chat-archived' : ''}${expanded ? ' chat-expanded' : artifact ? ' chat-archive-preview' : distant && !selected ? ' chat-distant' : ''}`}
      aria-label={node.title}>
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
                {narrow ? '.md' : converting ? 'Сжимаем контекст…' : 'Конвертировать в .md'}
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
          <button className="card-more nodrag" type="button" title={openLabel} aria-label={openLabel}
            onClick={event => {
              event.stopPropagation();
              if (artifact) data.openMarkdown(node.id);
              else data.open(node.id);
            }}>
            <MoreHorizontal size={17} />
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
      ) : expanded ? (
        <div className="chat-content" onClick={event => event.stopPropagation()}>
          {!node.archived && <ChatContext sources={contextSources} />}
          <ChatTranscript node={node} run={run} activity={data.activity} />
          <RunApprovals requests={run?.approvals} decide={(id, decision) => decideApproval(node.id, id, decision)} />
          <RunQuestions requests={run?.questions} answer={(id, answers) => answerQuestion(node.id, id, answers)} />
          {!node.archived && (
            <MessageEditor
              chatId={node.id}
              value={draft}
              onChange={value => changeDraft(node.id, value)}
              files={attachments}
              onFiles={value => changeFiles(node.id, value)}
              onSend={text => send(node.id, text, draft, attachments, settings)}
              busy={Boolean(run)}
              onStop={run?.kind === 'chat' ? () => stop(node.id) : undefined}
              stopping={run?.stopping}
              autoFocus
            />
          )}
        </div>
      ) : (
        <>
          <p>{run ? run.status : latest || (node.deferredHistory ? 'Открой чат, чтобы продолжить переписку' : node.archived ? 'Архив Markdown' : 'Новый чат')}</p>
          <div className="card-meta">
            <span className={run ? 'card-dot running' : 'card-dot'} />
            <span className="card-status">{converting ? 'Конвертация' : run ? 'Ответ в процессе' : node.archived ? 'В архиве' : draft ? 'Есть черновик' : node.deferredHistory ? 'Чат Codex' : lastMessage?.role === 'assistant' ? 'Готово' : lastMessage ? 'Без ответа' : 'Новый чат'}</span>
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

export const nodeTypes = {
  frame: memo(FrameNode, sameCardContent),
  chat: memo(ChatNode, sameCardContent),
  sticky: memo(StickyNode, sameCardContent),
  image: memo(ImageNode, sameCardContent),
  markdown: memo(MarkdownNode, sameCardContent),
  folder: memo(DirectoryEntryNode, sameCardContent),
  file: memo(DirectoryEntryNode, sameCardContent),
};
