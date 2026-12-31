import { createContext, useContext, useMemo } from 'react';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import ChatFormula from './ChatFormula.jsx';
import ChatVisualization from './ChatVisualization.jsx';
import ChatImage, { canvasImagePath, canvasImageUrl } from './ChatImage.jsx';
import { remarkChatMarkup, remarkHighlights } from './chat-markup.js';
import { chatReference, isBoardLink } from './connections.js';
import { parseWikiLink } from './note-links.js';

const localImageExtension = /\.(?:png|jpe?g|gif|webp|avif|bmp)(?:[?#].*)?$/i;
const wikiLinks = /\[\[[^\[\]\r\n]+\]\]/gu;
const linkContainers = new Set(['link', 'linkReference']);

// Files can appear or change while the Markdown stays the same. Refresh only
// the embedded images, even when the preview or message is memoized.
export const MarkdownImageRevision = createContext(0);

function MarkdownImage(props) {
  const revision = useContext(MarkdownImageRevision);
  return <ChatImage key={revision} {...props} />;
}

function isEscaped(text, position) {
  let start = position;
  while (start > 0 && text[start - 1] === '\\') start -= 1;
  return (position - start) % 2 !== 0;
}

function wikiText(node, source) {
  const display = [...node.value.matchAll(wikiLinks)];
  if (!display.length || !node.position) return [node];
  const from = node.position.start.offset;
  const parsed = [...source.slice(from, node.position.end.offset).matchAll(wikiLinks)];
  // Markdown may decode characters before exposing text nodes. Only pair syntaxes
  // that are present both in the original source and in the parsed text.
  if (display.length !== parsed.length) return [node];

  const children = [];
  let cursor = 0;
  for (const [index, visible] of display.entries()) {
    const raw = parsed[index];
    const start = from + raw.index;
    if (isEscaped(source, start) || (source[start - 1] === '!' && !isEscaped(source, start - 1))) continue;
    const link = parseWikiLink(raw[0]);
    if (!link) continue;

    if (cursor < visible.index) children.push({ type: 'text', value: node.value.slice(cursor, visible.index) });
    children.push({
      type: 'link',
      url: '#',
      data: { hProperties: { dataCanvasNoteReference: link.target } },
      children: [{ type: 'text', value: link.label }],
    });
    cursor = visible.index + visible[0].length;
  }
  if (!cursor) return [node];
  if (cursor < node.value.length) children.push({ type: 'text', value: node.value.slice(cursor) });
  return children;
}

function remarkWikiLinks() {
  return (tree, file) => {
    function rewrite(node) {
      if (!node.children || linkContainers.has(node.type)) return;
      node.children = node.children.flatMap(child => {
        if (child.type === 'text') return wikiText(child, file.value);
        rewrite(child);
        return [child];
      });
    }
    rewrite(tree);
  };
}

function noteLinkTitle(reference) {
  if (chatReference(reference)) return 'Открыть чат в отдельной вкладке';
  let label = reference;
  try { label = decodeURIComponent(reference); } catch { /* The filename can contain literal percent signs. */ }
  return `Открыть файл «${label}»`;
}

export default function BoardMarkdown({ children, chatId, chatRole, streaming, markdownId, onOpenNote, workspace }) {
  const collection = markdownId ? 'nodes' : 'chat';
  const imageId = markdownId || chatId;
  const localImagePrefix = canvasImagePath(collection, imageId, workspace) + '?';
  const Visualization = useMemo(() => workspace
    ? props => <ChatVisualization {...props} workspace={workspace} /> : ChatVisualization, [workspace]);
  const plugins = [remarkGfm];
  if (onOpenNote) plugins.push(remarkWikiLinks);
  if (chatRole && /[\\$<\uE200]/u.test(children)) {
    plugins.push([remarkChatMarkup, { source: children, assistant: chatRole === 'assistant', chatId, streaming }]);
  } else if (/<mark\s*>/iu.test(children)) {
    plugins.push(remarkHighlights);
  }
  return (
    <Markdown remarkPlugins={plugins} urlTransform={(url, key) => {
      if (key === 'src' || (!markdownId && localImageExtension.test(url))) return canvasImageUrl(collection, imageId, url, workspace);
      return defaultUrlTransform(url);
    }} components={{
      'orbis-formula': ChatFormula,
      'orbis-visualization': Visualization,
      img: ({ src, alt }) => <MarkdownImage src={src} alt={alt} linked={false} />,
      a: ({ node, href, children: label, ...props }) => {
        if (href?.startsWith(localImagePrefix)) {
          return <MarkdownImage src={href} alt={typeof label === 'string' ? label : undefined} />;
        }
        const wikiReference = node?.properties?.dataCanvasNoteReference;
        const reference = onOpenNote && (wikiReference ?? (href && isBoardLink(href) ? href : null));
        if (reference) {
          return <a href={href} title={noteLinkTitle(reference)} onClick={event => {
            event.preventDefault();
            event.stopPropagation();
            onOpenNote(reference);
          }} onDoubleClick={event => event.stopPropagation()}>{label}</a>;
        }
        return <a {...props} href={href} target="_blank" rel="noreferrer">{label}</a>;
      },
    }}>{children}</Markdown>
  );
}
