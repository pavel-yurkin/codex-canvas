import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, Image, MessageSquare, Sparkles } from 'lucide-react';
import { api } from './board.js';
import BoardMarkdown, { MarkdownImageRevision } from './BoardMarkdown.jsx';
import ChatImage, { canvasImagePath, chatImageUrl } from './ChatImage.jsx';
import { chatPreviewText, stripChatControls } from './chat-markup.js';
import { readViewState, trackPosition } from './view-state.js';
import RunActivity from './RunActivity.jsx';

function Exchange({ question, answer, example }) {
  return (
    <>
      {question && <p className="example-question">{question}</p>}
      <div className="exchange-author"><Sparkles size={15} aria-hidden="true" />Codex
        {example && <span>Пример диалога</span>}
      </div>
      {answer && <div className="example-answer"><p>{answer}</p></div>}
    </>
  );
}

// Show just the most recent exchange without requesting history for every card.
export function ChatPreview({ node, run, example }) {
  const last = node.messages?.at(-1);
  const user = node.messages?.findLast(message => message.role === 'user');
  const question = example?.question || user?.text || (user?.images?.length ? 'Изображение' : '');
  const answer = run?.questions?.length || run?.approvals?.length ? 'Открой чат, чтобы продолжить.'
    : run?.text || run?.status || example?.answer || (last?.role === 'assistant' ? last.text : '');
  return <div className="chat-preview">
    <Exchange question={question} answer={chatPreviewText(answer, { streaming: Boolean(run?.text) })} example={Boolean(example)} />
  </div>;
}

// Keep the worked example outside the live log, which follows new messages to the bottom.
export function ExampleDialogue({ example, sources = [] }) {
  return (
    <section className="chat-log example-dialogue nodrag nopan nowheel" aria-label="Учебный пример диалога">
      <header><BookOpen size={14} aria-hidden="true" />Учебный пример до первого сообщения</header>
      <Exchange question={example.question} answer={example.answer} example />
      {sources.filter(source => source.kind === 'image').map(source => (
        <ChatImage key={source.id} src={canvasImagePath('nodes', source.id)} alt={source.title} />
      ))}
      <p className="example-detail">{example.detail}</p>
    </section>
  );
}

const Message = memo(function Message({ role, text, images, chatId, streaming, openNote, workspace, pinned }) {
  const assistant = role === 'assistant';
  const source = assistant ? stripChatControls(text, streaming) : text;
  if (source !== text && !source.trim() && !images?.length) return null;
  const attachments = images?.map(image => <ChatImage key={image.path} src={chatImageUrl(chatId, image.path, workspace)} alt={image.name} />);
  return (
    <div className={`message ${assistant ? 'assistant' : 'user'}`}>
      <p className="message-author">{assistant && !pinned && <Sparkles size={13} />}{assistant ? 'Codex' : 'Ты'}</p>
      <div className="message-body">
        {source && <BoardMarkdown onOpenNote={openNote && (value => openNote(chatId, value))} chatId={chatId} chatRole={role}
          streaming={streaming} workspace={workspace}>{source}</BoardMarkdown>}
        {attachments?.length > 0 && (pinned ? attachments : <div className="chat-images">{attachments}</div>)}
      </div>
    </div>
  );
});

export function PinnedChatHistory({ node, workspace }) {
  return <div className="pinned-chat-history">
    {node.messages.slice(-20).map((message, index) => <Message key={index} chatId={node.id} workspace={workspace} pinned {...message} />)}
  </div>;
}

export default memo(function ChatTranscript({ node, run, activity, scrollPositions, openNote }) {
  const scroll = useRef(null);
  const messageList = useRef(null);
  const followsLatest = useRef(true);
  const followedTop = useRef(0);
  const [generated, setGenerated] = useState([]);
  const [imageRevision, setImageRevision] = useState(0);
  const [storedActivity, setStoredActivity] = useState([]);
  const messages = node.messages || [];
  const active = Boolean(run);
  const messageCount = messages.length;

  useEffect(() => {
    if (!node.threadId || active) return;
    let current = true;
    const loadImages = () => api('/chat/' + node.id + '/generated-images')
      .then(result => { if (current) setGenerated(result.images); })
      .catch(() => {});
    function refreshImages() {
      setImageRevision(revision => revision + 1);
      loadImages();
    }
    loadImages();
    window.addEventListener('focus', refreshImages);
    return () => {
      current = false;
      window.removeEventListener('focus', refreshImages);
    };
  }, [node.id, node.threadId, active, messageCount]);

  useEffect(() => {
    if (!node.threadId || active || activity) return;
    let current = true;
    api('/chat/' + node.id + '/activity')
      .then(result => { if (current) setStoredActivity(result.activity); })
      .catch(() => {});
    return () => { current = false; };
  }, [node.id, node.threadId, active, activity, messageCount]);

  function showLatest() {
    if (followsLatest.current && scroll.current) {
      scroll.current.scrollTop = scroll.current.scrollHeight;
      followedTop.current = scroll.current.scrollTop;
    }
  }

  // Keep the reading position for a tab, without retaining its entire message DOM.
  useLayoutEffect(() => {
    const kind = scrollPositions ? 'chat' : 'chat-card';
    const saved = scrollPositions?.get(node.id) ?? readViewState(kind, node.id);
    followsLatest.current = !Number.isFinite(saved) || saved < 0;
    const element = scroll.current;
    if (!followsLatest.current) {
      element.scrollTop = saved;
      followedTop.current = element.scrollTop;
    }
    return trackPosition(element, kind, node.id, () => followsLatest.current ? null : Math.max(0, element.scrollTop));
  }, [node.id, scrollPositions]);

  useLayoutEffect(showLatest, [messages, run?.text, run?.status, generated, activity, storedActivity]);

  // Typesetting and font loading can resize the transcript after React commits.
  useLayoutEffect(() => {
    const observer = new ResizeObserver(showLatest);
    observer.observe(messageList.current);
    observer.observe(scroll.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="chat-log nodrag nopan nowheel" ref={scroll} role="log" aria-label="Переписка"
      onLoadCapture={event => { if (event.target.tagName === 'IMG') showLatest(); }}
      onScroll={event => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        // A delayed scroll event can include the browser's own anchor adjustment.
        // Detach from the end only when the reader moves up.
        const movedUp = scrollTop < followedTop.current;
        followedTop.current = scrollTop;
        if (followsLatest.current && !movedUp) return;
        followsLatest.current = scrollHeight - scrollTop - clientHeight < 28;
        if (followsLatest.current) scrollPositions?.delete(node.id);
        else scrollPositions?.set(node.id, scrollTop);
      }}>
      {messages.length === 0 && !run && (
        <div className="empty-chat">
          <div className="empty-chat-mark"><MessageSquare size={19} strokeWidth={1.6} /></div>
          <strong>{node.archived ? 'Пустой архив' : 'Начни разговор'}</strong>
        </div>
      )}
      <MarkdownImageRevision.Provider value={imageRevision}>
        <div ref={messageList}>
          {messages.map((message, index) => <Message key={index} chatId={node.id} openNote={openNote} {...message} />)}
          {run?.text && <Message role="assistant" text={run.text} chatId={node.id} openNote={openNote} streaming />}
        </div>
      </MarkdownImageRevision.Provider>
      {generated.length > 0 && (
        <section className="generated-images" aria-label="Изображения Codex">
          <h3><Image size={14} /> Изображения Codex</h3>
          <div className="chat-images">
            {generated.map((image, index) => <ChatImage key={image.id} src={image.url} alt={'Изображение Codex ' + (index + 1)} />)}
          </div>
        </section>
      )}
      <RunActivity activity={activity || storedActivity} />
      {run && <p className="chat-status"><span className="card-dot running" />{run.status}</p>}
    </div>
  );
});
