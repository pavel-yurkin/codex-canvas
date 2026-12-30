import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { FileDown, FileOutput, GitFork, LoaderCircle, LocateFixed, MessageSquare, Pencil } from 'lucide-react';
import { canSaveChatTranscript } from './board.js';
import ChatContext from './ChatContext.jsx';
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

export function exampleForChat(node) {
  const example = node.exampleDialogue;
  if (!example || node.messages?.length || node.threadId || node.archived || node.deferredHistory) return null;
  return [example.question, example.answer, example.detail].every(text => typeof text === 'string' && text.trim())
    ? example : null;
}

export function RenameChatButton({ data, inTab = false }) {
  const { node, rename } = data;
  if (!rename || data.placing) return null;
  return (
    <button type="button" className={inTab ? 'icon-btn chat-rename' : 'card-more chat-rename nodrag nopan'}
      aria-label="Переименовать чат" title="Переименовать чат"
      onClick={event => { event.stopPropagation(); rename(node); }}
      onDoubleClick={event => event.stopPropagation()}>
      <Pencil size={14} aria-hidden="true" />
    </button>
  );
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
  const { node, run, convert, exportChat } = data;
  const { catalog, options, changeOptions } = useContext(ChatDraftsContext);
  const settings = options[node.id] ?? node.runDefaults;
  const converting = run?.kind === 'convert';
  const artifact = node.archived && node.artifactPath;
  return (
    <>
      {!node.archived && <RunOptions catalog={catalog} options={settings}
        onChange={value => changeOptions(node.id, value)} disabled={Boolean(run)} />}
      <button className="button outline chat-export" type="button" disabled={Boolean(run) || !canSaveChatTranscript(node)}
        title="Сохранить переписку в .md" aria-label="Сохранить переписку в .md"
        onClick={event => { event.stopPropagation(); exportChat(node.id); }}>
        {run?.kind === 'export' ? <LoaderCircle size={14} className="conversion-spinner" /> : <FileDown size={14} />}
        {!compact && <span>Сохранить .md</span>}
      </button>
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
      {expanded && !node.archived && <ChatContext data={data} />}
      {inline ? <ChatPreview node={node} run={run} example={example} /> : example
        ? <ExampleDialogue example={example} sources={contextSources} />
        : <ChatTranscript openNote={data.openNote} node={node} run={run} activity={data.activity} scrollPositions={scrollPositions} />}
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
  // A deferred transcript can arrive after the user moved to the other pane.
  useEffect(() => {
    if (!focused) focusOnOpen.current = false;
  }, [focused]);
  return (
    <section className="chat-tab" data-chat-id={node.id} aria-label={`Чат Codex «${node.title}»`}>
      <header className="chat-tab-heading">
        <MessageSquare size={17} aria-hidden="true" />
        <div className="chat-tab-title">
          <h2 title={node.title}>{node.title}</h2>
          <RenameChatButton data={data} inTab />
        </div>
        <div className="chat-header-actions">
          <button type="button" className="button outline chat-locate" title={node.hidden ? 'Вернуть на канвас' : 'Показать карточку на канвасе'}
            aria-label={node.hidden ? 'Вернуть на канвас' : 'Показать карточку на канвасе'} onClick={() => onLocate(node.id)}>
            <LocateFixed size={15} /><span>{node.hidden ? 'Вернуть на канвас' : 'На канвас'}</span>
          </button>
          <ForkChatButton data={data} inTab />
          <ChatRunActions data={data} />
        </div>
      </header>
      <ChatContent data={data} autoFocus={focused && focusOnOpen.current} scrollPositions={scrollPositions} />
    </section>
  );
}
