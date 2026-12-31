import { useState } from 'react';
import { File, FileText, Folder, Globe, Image, ListChecks, PenTool, Play, Presentation, Table2 } from 'lucide-react';
import { webLinkType } from './web-links.js';
import './web-link-preview.css';

const types = {
  youtube: { Icon: Play, label: 'YouTube', fallback: 'Видео на YouTube' },
  'google-docs': { Icon: FileText, label: 'Google Docs', fallback: 'Документ Google' },
  'google-sheets': { Icon: Table2, label: 'Google Sheets', fallback: 'Таблица Google' },
  'google-slides': { Icon: Presentation, label: 'Google Slides', fallback: 'Презентация Google' },
  'google-forms': { Icon: ListChecks, label: 'Google Forms', fallback: 'Форма Google' },
  'google-drawings': { Icon: PenTool, label: 'Google Drawings', fallback: 'Рисунок Google' },
  'google-drive': { Icon: Folder, label: 'Google Drive', fallback: 'Файл на Google Диске' },
  pdf: { Icon: FileText, label: 'PDF', fallback: 'Документ PDF', file: true },
  image: { Icon: Image, label: 'Изображение', fallback: 'Изображение', file: true },
  file: { Icon: File, label: 'Файл', fallback: 'Файл', file: true },
  web: { Icon: Globe, label: 'Веб-страница' },
};

function filename(url) {
  const segment = url.pathname.split('/').at(-1);
  try { return decodeURIComponent(segment).replace(/[\p{Cc}]/gu, '').trim().slice(0, 120); }
  catch { return segment.slice(0, 120); }
}

export function webLinkPresentation(node, metadata) {
  const url = new URL(node.url);
  const kind = webLinkType(url);
  const type = types[kind];
  const host = url.hostname;
  const pageTitle = metadata?.title === host ? '' : metadata?.title;
  const title = node.title !== host ? node.title : pageTitle || (type.file && filename(url)) || type.fallback || host;
  return { kind, title, pageTitle, type, host };
}

export default function WebLinkPreview({ node, metadata, imageUrl, summary, placing = false }) {
  const { kind, type, host, pageTitle, title } = summary;
  const [failedImage, setFailedImage] = useState(null);
  const hasImage = imageUrl && imageUrl !== failedImage;
  const description = metadata?.description;
  const hint = metadata && !pageTitle && !description && !type.file ? 'Название страницы недоступно' : '';
  const label = kind === 'web' && title !== host ? host : type.label;
  return <div className="web-link-content" data-link-type={kind}>
    <div className="web-link-preview" data-has-image={Boolean(hasImage)}>
      {hasImage ? <img src={imageUrl} alt="" draggable={false} onError={() => setFailedImage(imageUrl)} />
        : <div className="web-link-summary">
          <span className="web-link-art"><type.Icon size={23} strokeWidth={1.7} aria-hidden="true" /></span>
          {(description || hint) && <p title={description || hint}>{description || hint}</p>}
        </div>}
      {kind === 'youtube' && hasImage && !placing && (
        <a className="web-link-play nodrag nopan" aria-label="Открыть видео на YouTube" href={node.url}
          title="Открыть видео на YouTube" target="_blank" rel="noopener noreferrer"
          onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
          <Play size={19} fill="currentColor" aria-hidden="true" />
        </a>
      )}
    </div>
    <div className="web-link-host" title={node.url}>
      <span>{label}</span>
      {hasImage && description && <span className="web-link-description" title={description}>{description}</span>}
    </div>
  </div>;
}
