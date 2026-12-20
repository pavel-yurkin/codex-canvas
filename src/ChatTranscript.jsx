import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Image, MessageSquare, Sparkles } from 'lucide-react';
import { api } from './board.js';
import BoardMarkdown from './BoardMarkdown.jsx';
import ChatImage, { chatImageUrl } from './ChatImage.jsx';
import RunActivity from './RunActivity.jsx';

function Message({ role, text, images, chatId }) {
  const assistant = role === 'assistant';
  return (
    <div className={`message ${assistant ? 'assistant' : 'user'}`}>
      <p className="message-author">{assistant && <Sparkles size={13} />}{assistant ? 'Codex' : 'Ты'}</p>
      <div className="message-body">
        {text && <BoardMarkdown chatId={chatId}>{text}</BoardMarkdown>}
        {images?.length > 0 && (
          <div className="chat-images">
            {images.map(image => <ChatImage key={image.path} src={chatImageUrl(chatId, image.path)} alt={image.name} />)}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ChatTranscript({ node, run, activity }) {
  const scroll = useRef(null);
  const followsLatest = useRef(true);
  const [generated, setGenerated] = useState([]);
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
    loadImages();
    window.addEventListener('focus', loadImages);
    return () => {
      current = false;
      window.removeEventListener('focus', loadImages);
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
    }
  }

  useLayoutEffect(showLatest, [messages, run?.text, run?.status, generated, activity, storedActivity]);

  return (
    <div className="chat-log nodrag nopan nowheel" ref={scroll} role="log" aria-label="Переписка"
      onLoadCapture={event => { if (event.target.tagName === 'IMG') showLatest(); }}
      onScroll={event => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        followsLatest.current = scrollHeight - scrollTop - clientHeight < 28;
      }}>
      {messages.length === 0 && !run && (
        <div className="empty-chat">
          <div className="empty-chat-mark"><MessageSquare size={19} strokeWidth={1.6} /></div>
          <strong>{node.archived ? 'Пустой архив' : 'Начни разговор'}</strong>
        </div>
      )}
      {messages.map((message, index) => <Message key={index} chatId={node.id} {...message} />)}
      {run?.text && <Message role="assistant" text={run.text} chatId={node.id} />}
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
}
