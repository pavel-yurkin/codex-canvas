import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { File, FileOutput, FileText, Folder, GitFork, Link2, LoaderCircle, LocateFixed, MessageSquare, StickyNote } from 'lucide-react';
import ChatImage, { canvasImagePath } from './ChatImage.jsx';
import ChatTranscript, { ChatPreview, ExampleDialogue } from './ChatTranscript.jsx';
import MessageEditor from './MessageEditor.jsx';
import RunApprovals from './RunApprovals.jsx';
import RunOptions, { ComposerOptions } from './RunOptions.jsx';
import RunQuestions from './RunQuestions.jsx';
import './chat-example.css';
import './chat-tab.css';

export const ChatDraftsContext = createContext(null);
export const ChatRunsContext = createContext(null);

// A stream updates its card and tab without replacing the canvas node list.
export function useChatData(data) {
  const { running, chatActivity, chatHistoryStatus } = useContext(ChatRunsContext);
  const { id } = data.node;
  const run = running[id];
  const activity = chatActivity[id];
  const historyStatus = chatHistoryStatus[id];
  return useMemo(() => ({ ...data, run, activity, historyStatus }), [data, run, activity, historyStatus]);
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

export function exampleForChat(node) {
  const example = node.exampleDialogue;
  if (!example || node.messages?.length || node.threadId || node.archived || node.deferredHistory) return null;
  return [example.question, example.answer, example.detail].every(text => typeof text === 'string' && text.trim())
    ? example : null;
}

export function ForkChatButton({ data, inTab = false }) {
  const { node, run, forkChat } = data;
  if (node.archived) return null;
  const busy = run?.kind === 'fork';
  const label = busy ? 'Создаём копию чата…' : 'Разветвить чат';
  return (
    <button type="button" className={inTab ? 'button outline chat-fork' : 'card-more chat-fork nodrag nopan'}
      aria-label={label} disabled={Boolean(run)}
      title={run ? run.status : 'Разветвить чат — создать рядом независимую копию со всей перепиской'}
      onClick={event => { event.stopPropagation(); forkChat(node.id, inTab); }}>
      {busy ? <LoaderCircle size={15} className="conversion-spinner" /> : <GitFork size={15} aria-hidden="true" />}
      {inTab && <span>Разветвить</span>}
    </button>
  );
}

export function ChatRunActions({ data, compact }) {
  const { node, run, convert } = data;
  const { catalog, options, changeOptions } = useContext(ChatDraftsContext);
  const settings = options[node.id] ?? node.runDefaults;
  const converting = run?.kind === 'convert';
  const artifact = node.archived && node.artifactPath;
  return (
    <>
      {!node.archived && <RunOptions catalog={catalog} options={settings}
        onChange={value => changeOptions(node.id, value)} disabled={Boolean(run)} />}
      {!artifact && (
        <button className="button outline chat-convert" type="button" disabled={Boolean(run) || !node.messages?.length}
          title={!node.messages?.length ? 'Сначала отправь сообщение' : 'Сжать переписку и сохранить итог'}
          aria-label={converting ? 'Сжимаем контекст' : 'Конвертировать в .md'}
          onClick={event => { event.stopPropagation(); convert(node.id); }}>
          {converting ? <LoaderCircle size={14} className="conversion-spinner" /> : <FileOutput size={14} />}
          {compact ? '.md' : <span>{converting ? 'Сжимаем контекст…' : 'Конвертировать в .md'}</span>}
        </button>
      )}
    </>
  );
}

export function ChatContent({ data, inline = false, autoFocus = true, scrollPositions }) {
  const { node, run, historyStatus, loadHistory, send, stop, decideApproval, answerQuestion, contextSources = [] } = data;
  const { drafts, changeDraft, files, changeFiles, options, catalog, changeOptions } = useContext(ChatDraftsContext);
  const draft = drafts[node.id] || '';
  const attachments = files[node.id] || [];
  const settings = options[node.id] ?? node.runDefaults;
  const example = !run && exampleForChat(node);
  const promptTemplate = typeof node.promptTemplate === 'string' ? node.promptTemplate.trim() : '';
  const expanded = !inline;
  const openChat = () => data.open(node.id);
  useEffect(() => {
    if (expanded && node.deferredHistory && !historyStatus) loadHistory(node.id);
  }, [expanded, node.id, node.deferredHistory, historyStatus, loadHistory]);

  return expanded && node.deferredHistory ? (
    <div className="chat-history-placeholder nodrag nopan" role="status" onClick={event => event.stopPropagation()}>
      {historyStatus?.status === 'error' ? (
        <><p>{historyStatus.error || 'Не удалось прочитать историю чата.'}</p>
          <button type="button" className="button outline" onClick={() => loadHistory(node.id)}>Повторить</button></>
      ) : <><LoaderCircle size={18} className="conversion-spinner" aria-hidden="true" /><span>Загружаем историю чата…</span></>}
    </div>
  ) : (
    <div className="chat-content" inert={inline && data.placing || undefined} onClick={event => event.stopPropagation()}>
      {expanded && !node.archived && <ChatContext sources={contextSources} />}
      {inline ? <ChatPreview node={node} run={run} example={example} /> : example
        ? <ExampleDialogue example={example} sources={contextSources} />
        : <ChatTranscript node={node} run={run} activity={data.activity} scrollPositions={scrollPositions} />}
      {expanded && <RunApprovals requests={run?.approvals} decide={(id, decision) => decideApproval(node.id, id, decision)} />}
      {expanded && <RunQuestions requests={run?.questions}
        edit={(id, question, response) => data.editQuestion(node.id, id, question, response)}
        answer={(id, answers) => answerQuestion(node.id, id, answers)} />}
      {!node.archived && (
        <MessageEditor
          chatId={node.id}
          runControls={<ComposerOptions catalog={catalog} options={settings}
            onChange={value => changeOptions(node.id, value)} disabled={Boolean(run)} />}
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
          autoFocus={expanded && autoFocus}
          onExpand={inline ? openChat : undefined}
          contextCount={contextSources.length}
          label={inline ? 'Сообщение Codex · ' + node.title : 'Сообщение Codex'}
        />
      )}
    </div>
  );
}

export default function ChatTab({ data: card, focused, onLocate, scrollPositions }) {
  const data = useChatData(card);
  const { node } = data;
  // Clicking anywhere inside an already visible split must not steal focus from its controls.
  const focusOnOpen = useRef(focused);
  return (
    <section className="chat-tab" aria-label={`Чат Codex «${node.title}»`}>
      <header className="chat-tab-heading">
        <MessageSquare size={17} aria-hidden="true" />
        <h2 title={node.title}>{node.title}</h2>
        <div className="chat-header-actions">
          <button type="button" className="button outline chat-locate" title={node.hidden ? 'Вернуть на канвас' : 'Показать карточку на канвасе'}
            aria-label={node.hidden ? 'Вернуть на канвас' : 'Показать карточку на канвасе'} onClick={() => onLocate(node.id)}>
            <LocateFixed size={15} /><span>{node.hidden ? 'Вернуть на канвас' : 'На канвас'}</span>
          </button>
          <ForkChatButton data={data} inTab />
          <ChatRunActions data={data} />
        </div>
      </header>
      <ChatContent data={data} autoFocus={focusOnOpen.current} scrollPositions={scrollPositions} />
    </section>
  );
}
