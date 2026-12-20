import { createContext, memo, useContext } from 'react';
import { Handle, NodeResizer, Position } from '@xyflow/react';
import { FileOutput, FileText, Folder, LoaderCircle, Maximize2, MessageSquare, Minimize2, MoreHorizontal } from 'lucide-react';
import ArtifactPreview from './ArtifactPreview.jsx';
import ChatTranscript from './ChatTranscript.jsx';
import { ImageNode, MarkdownNode, StickyNode } from './MediaNodes.jsx';
import MessageEditor from './MessageEditor.jsx';
import RunApprovals from './RunApprovals.jsx';
import RunOptions from './RunOptions.jsx';
import RunQuestions from './RunQuestions.jsx';

export const ChatDraftsContext = createContext(null);

export function FrameNode({ data, selected }) {
  const { node, target, resize, resizeEnd } = data;
  return (
    <section className={`frame frame-tone-${node.depth % 3}${target ? ' frame-target' : ''}${selected ? ' frame-selected' : ''}`}>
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

export function ChatNode({ data, selected }) {
  const { node, run, expanded, narrow, large, resizeChat, linkStart, send, stop, decideApproval, answerQuestion, convert, close, showDetails } = data;
  const { drafts, changeDraft, files, changeFiles, options, changeOptions } = useContext(ChatDraftsContext);
  const draft = drafts[node.id] || '';
  const attachments = files[node.id] || [];
  const settings = options[node.id] ?? node.runDefaults;
  const latest = node.messages?.at(-1)?.text?.replace(/[#*_`]/g, '').replace(/\s+/g, ' ');
  const artifact = node.archived && node.artifactPath;
  const converting = run?.kind === 'convert';
  const openLabel = artifact ? 'Открыть Markdown' : node.archived ? 'Открыть архив' : 'Открыть чат';
  const Icon = node.archived ? FileText : MessageSquare;
  return (
    <article className={`chat-card${selected || linkStart ? ' chat-selected' : ''}${node.archived ? ' chat-archived' : ''}${expanded ? ' chat-expanded' : artifact ? ' chat-archive-preview' : ''}`}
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
      {artifact ? <ArtifactPreview key={artifact + ':' + data.markdownRevision} id={node.id} openNote={data.openNote} /> : expanded ? (
        <div className="chat-content" onClick={event => event.stopPropagation()}>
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
          <p>{run ? run.status : latest || (node.archived ? 'Архив Markdown' : 'Новый чат')}</p>
          <div className="card-meta">
            <span className={run ? 'card-dot running' : 'card-dot'} />
            {converting ? 'Конвертация' : run ? 'Ответ в процессе' : node.archived ? 'В архиве' : draft ? 'Есть черновик' : 'Сохраняется в Markdown'}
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
};
