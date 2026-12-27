import { parser, GFM } from '@lezer/markdown';

const markdownParser = parser.configure(GFM);
const ignored = new Set(['HeaderMark', 'EmphasisMark', 'StrikethroughMark', 'CodeMark',
  'LinkMark', 'URL', 'LinkLabel', 'HTMLTag', 'Comment']);

function inlineText(markdown, node) {
  if (ignored.has(node.name)) return '';
  if (node.name === 'Escape') return markdown.slice(node.from + 1, node.to);

  let result = '';
  let cursor = node.from;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    result += markdown.slice(cursor, child.from) + inlineText(markdown, child);
    cursor = child.to;
  }
  return result + markdown.slice(cursor, node.to);
}

export function findNoteHeading(markdown, tree) {
  // Both supported H1 syntaxes require a literal marker (ATX # or Setext =).
  if (!tree && !markdown.includes('#') && !markdown.includes('=')) return null;
  const document = (tree ?? markdownParser.parse(markdown)).topNode;
  for (let block = document.firstChild; block; block = block.nextSibling) {
    if (block.name !== 'ATXHeading1' && block.name !== 'SetextHeading1') continue;
    const heading = inlineText(markdown, block).replace(/\s+/gu, ' ').trim();
    if (heading) return { heading, from: block.from, to: block.to };
  }
  return null;
}

export function notePreview(markdown) {
  const title = markdown === null ? null : findNoteHeading(markdown);
  if (!title) return { heading: '', markdown };
  return { heading: title.heading, markdown: markdown.slice(0, title.from) + markdown.slice(title.to) };
}
