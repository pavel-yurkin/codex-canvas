import { useState } from 'react';
import { ImageOff } from 'lucide-react';
import { workspaceAPIPath } from './workspace-api.js';

export function canvasImagePath(collection, id, workspace) {
  return workspaceAPIPath('/' + collection + '/' + encodeURIComponent(id) + '/image', workspace);
}

export function canvasImageUrl(collection, id, reference, workspace) {
  if (!reference) return '';
  if (/^https?:\/\//i.test(reference)) return reference;
  if (!id || reference.startsWith('//')) return '';
  const scheme = reference.match(/^([a-z][a-z\d+.-]*):/i)?.[1]?.toLowerCase();
  if (scheme && scheme !== 'file' && scheme !== 'sandbox') return '';
  return canvasImagePath(collection, id, workspace) + '?' + new URLSearchParams({ path: reference });
}

export function chatImageUrl(chatId, reference, workspace) {
  return canvasImageUrl('chat', chatId, reference, workspace);
}

export default function ChatImage({ src, alt = 'Изображение', linked = true }) {
  const [failedSrc, setFailedSrc] = useState(null);
  if (!src || failedSrc === src) {
    return <span className="image-unavailable"><ImageOff size={15} />{alt || 'Изображение недоступно'}</span>;
  }
  const image = <img className="chat-image" src={src} alt={alt} loading="lazy"
    referrerPolicy="no-referrer" onError={() => setFailedSrc(src)} />;
  if (!linked) return image;
  return (
    <a className="chat-image-link" href={src} target="_blank" rel="noreferrer" aria-label={'Открыть изображение: ' + alt}>
      {image}
    </a>
  );
}
