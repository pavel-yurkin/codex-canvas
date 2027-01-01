import { syntaxTree } from '@codemirror/language';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { canvasImageUrl } from './ChatImage.jsx';
import { isBoardLink } from './connections.js';
import { parseWikiLink } from './note-links.js';
import { liveTables, tableRowAt } from './markdown-tables.js';
import './live-markdown.css';

const hidden = Decoration.replace({});
const syntax = Decoration.mark({ class: 'cm-live-syntax' });
const listNumber = Decoration.mark({ class: 'cm-live-list-mark' });
const highlight = Decoration.mark({ tagName: 'mark' });
const highlightDelimiter = { resolve: 'Highlight', mark: 'HighlightMark' };
const highlightTag = /<(\/?)mark\s*>/iuy;
const inlineMarkup = {
  StrongEmphasis: ['EmphasisMark', 'cm-live-bold'],
  Emphasis: ['EmphasisMark', 'cm-live-emphasis'],
  Strikethrough: ['StrikethroughMark', 'cm-live-strike'],
  InlineCode: ['CodeMark', 'cm-live-inline-code'],
};

export const highlightMarkdown = {
  defineNodes: ['Highlight', 'HighlightMark'],
  parseInline: [{
    name: 'Highlight',
    before: 'HTMLTag',
    parse(context, next, start) {
      if (next !== 60) return -1;
      highlightTag.lastIndex = start - context.offset;
      const tag = highlightTag.exec(context.text);
      if (!tag) return -1;
      const closing = Boolean(tag[1]);
      return context.addDelimiter(highlightDelimiter, start, start + tag[0].length, !closing, closing);
    },
  }],
};

class MarkerWidget extends WidgetType {
  constructor(className, text, label) {
    super();
    this.className = className;
    this.text = text;
    this.label = label;
  }

  eq(other) {
    return this.className === other.className && this.text === other.text;
  }

  toDOM(view) {
    const element = view.dom.ownerDocument.createElement('span');
    element.className = this.className;
    element.textContent = this.text;
    if (this.label) element.setAttribute('aria-label', this.label);
    else element.setAttribute('aria-hidden', 'true');
    return element;
  }

  ignoreEvent() { return false; }
}

class ImageWidget extends WidgetType {
  constructor(src, alt) {
    super();
    this.src = src;
    this.alt = alt;
  }

  eq(other) {
    return this.src === other.src && this.alt === other.alt;
  }

  toDOM(view) {
    const document = view.dom.ownerDocument;
    const wrapper = document.createElement('span');
    wrapper.className = 'cm-live-image';
    const image = document.createElement('img');
    image.alt = this.alt;
    image.loading = 'lazy';
    image.decoding = 'async';
    image.draggable = false;
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => {
      wrapper.classList.add('cm-live-image-error');
      wrapper.textContent = this.alt || 'Изображение недоступно';
    }, { once: true });
    image.src = this.src;
    wrapper.append(image);
    return wrapper;
  }

  ignoreEvent() { return false; }
}

const bullet = Decoration.replace({ widget: new MarkerWidget('cm-live-bullet', '•') });
const unchecked = Decoration.replace({ widget: new MarkerWidget('cm-live-task', '', 'Не выполнено') });
const checked = Decoration.replace({ widget: new MarkerWidget('cm-live-task cm-live-task-checked', '✓', 'Выполнено') });

function unescapeMarkdown(text) {
  return text.replace(/\\([\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e])/g, '$1');
}

function safeExternalHref(value, autolink = false) {
  let target = value;
  if (autolink && /^www\./i.test(target)) target = 'https://' + target;
  if (autolink && /^[^\s@:]+@[^\s@:]+$/.test(target)) target = 'mailto:' + target;
  if (!/^(?:https?:\/\/|mailto:)/i.test(target)) return null;
  try {
    return new URL(target).href;
  } catch {
    return null;
  }
}

function buildDecorations(view, { id, chat }) {
  const { state, viewport } = view;
  const { doc } = state;
  const raw = node => doc.sliceString(node.from, node.to);
  const ranges = [];
  const styledLines = new Map();
  const activeLines = view.hasFocus ? state.selection.ranges.map(range => {
    const table = tableRowAt(state, range.head);
    if (table) return table.cells[table.column];
    return { from: doc.lineAt(range.from).from, to: doc.lineAt(range.to).to };
  }) : [];
  const showsSource = (from, to) => activeLines.some(line => line.from <= to && line.to >= from);
  const sameLine = (from, to) => to <= doc.lineAt(from).to;

  function mark(from, to, className, attributes) {
    if (from < to) ranges.push(Decoration.mark({ class: className, attributes }).range(from, to));
  }

  function marker(from, to, replacement = hidden) {
    if (from >= to || !sameLine(from, to)) return;
    ranges.push((showsSource(from, to) ? syntax : replacement).range(from, to));
  }

  function styleLines(from, to, className) {
    const first = doc.lineAt(Math.max(from, viewport.from)).number;
    const last = doc.lineAt(Math.min(to - 1, viewport.to)).number;
    for (let number = first; number <= last; number++) {
      const { from: start } = doc.line(number);
      if (!styledLines.has(start)) styledLines.set(start, new Set());
      styledLines.get(start).add(className);
    }
  }

  function destination(url) {
    const text = raw(url);
    return unescapeMarkdown(text.startsWith('<') && text.endsWith('>') ? text.slice(1, -1) : text);
  }

  function linkLabel(from, to, href, note) {
    const target = note || href;
    const title = target && `Открыть ссылку (Ctrl/⌘ + клик)\n${target}`;
    if (note) mark(from, to, 'cm-live-link cm-live-note-link', { 'data-live-note': note, title });
    else mark(from, to, 'cm-live-link', href ? { 'data-live-href': href, title } : undefined);
  }

  function link(node) {
    const marks = node.getChildren('LinkMark');
    const [opening, closing] = marks;
    const url = node.getChild('URL');
    const referenceLabel = node.getChild('LinkLabel');
    if (!opening || !closing || (!url && !referenceLabel && marks.length < 3)) return;

    if (node.name === 'Image') {
      if (!url || !sameLine(node.from, node.to) || showsSource(node.from, node.to)) return;
      const src = canvasImageUrl(chat ? 'chat' : 'nodes', id, destination(url));
      if (!src) return;
      const alt = unescapeMarkdown(doc.sliceString(opening.to, closing.from));
      ranges.push(Decoration.replace({ widget: new ImageWidget(src, alt) }).range(node.from, node.to));
      return false;
    }

    const target = url ? destination(url) : '';
    const note = isBoardLink(target) ? target : null;
    linkLabel(opening.to, closing.from, safeExternalHref(target), note);
    if (sameLine(node.from, node.to)) {
      marker(opening.from, opening.to);
      marker(closing.from, node.to);
    }
  }

  function wikiLink(node) {
    const parsed = parseWikiLink(raw(node));
    const target = node.getChild('WikiTarget');
    const alias = node.getChild('WikiAlias');
    if (!parsed || !target) return;
    const label = alias && raw(alias).trim() ? alias : target;
    const source = raw(label);
    const from = label.from + source.length - source.trimStart().length;
    const to = label.from + source.trimEnd().length;
    linkLabel(from, to, null, parsed.target);

    if (showsSource(node.from, node.to)) {
      marker(node.from, target.from);
      marker(node.to - 2, node.to);
      if (parsed.aliasOffset >= 0) {
        const pipe = node.from + parsed.aliasOffset;
        marker(pipe, pipe + 1);
      }
      if (label !== target) linkLabel(target.from, target.to, null, parsed.target);
    } else {
      marker(node.from, from);
      marker(to, node.to);
      for (const escape of source.matchAll(/\\[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/g)) {
        const position = label.from + escape.index;
        marker(position, position + 1);
      }
    }
  }

  syntaxTree(state).iterate({
    from: viewport.from,
    to: viewport.to,
    enter({ node, name, from, to }) {
      const heading = /^(ATX|Setext)Heading([1-6])$/.exec(name);
      if (heading) {
        const delimiter = heading[1] === 'Setext' ? node.getChild('HeaderMark') : null;
        const textEnd = delimiter ? doc.lineAt(delimiter.from).from - 1 : to;
        if (from < textEnd) styleLines(from, textEnd, 'cm-live-heading cm-live-h' + heading[2]);
      } else if (name === 'HeaderMark') {
        const line = doc.lineAt(from);
        if (node.parent?.name.startsWith('ATX')) {
          if (from === node.parent.from) {
            to += /^[ \t]*/.exec(doc.sliceString(to, line.to))[0].length;
          } else {
            from -= /[ \t]*$/.exec(doc.sliceString(line.from, from))[0].length;
          }
        }
        marker(from, to);
      } else if (name === 'Highlight') {
        const [opening, closing] = node.getChildren('HighlightMark');
        if (opening.to < closing.from) ranges.push(highlight.range(opening.to, closing.from));
        marker(opening.from, opening.to);
        marker(closing.from, closing.to);
      } else if (inlineMarkup[name]) {
        const [type, className] = inlineMarkup[name];
        const [opening, closing] = node.getChildren(type);
        if (opening && closing) {
          mark(opening.to, closing.from, className);
          marker(opening.from, opening.to);
          marker(closing.from, closing.to);
        }
      } else if (name === 'Blockquote' || name === 'FencedCode' || name === 'CodeBlock' || name === 'TableHeader') {
        const style = {
          Blockquote: 'cm-live-quote',
          FencedCode: 'cm-live-code-line',
          CodeBlock: 'cm-live-code-line',
          TableHeader: 'cm-live-table-header',
        }[name];
        styleLines(from, to, style);
      } else if (name === 'CodeMark' && node.parent?.name === 'FencedCode') {
        marker(from, doc.lineAt(from).to);
      } else if (name === 'QuoteMark') {
        const line = doc.lineAt(from);
        marker(from, Math.min(line.to, to + (doc.sliceString(to, to + 1) === ' ' ? 1 : 0)));
      } else if (name === 'ListMark') {
        marker(from, to, /^[-+*]$/.test(raw(node)) ? bullet : listNumber);
      } else if (name === 'TaskMarker') {
        marker(from, to, raw(node).toLowerCase() === '[x]' ? checked : unchecked);
      } else if (name === 'Escape' && raw(node) === '\\|' && node.parent?.name === 'TableCell') {
        marker(from, from + 1);
      } else if (name === 'WikiLink') {
        wikiLink(node);
      } else if (name === 'Link' || name === 'Image') {
        return link(node);
      } else if (name === 'Autolink') {
        const url = node.getChild('URL');
        if (url) {
          linkLabel(url.from, url.to, safeExternalHref(destination(url), true));
          marker(from, url.from);
          marker(url.to, to);
        }
      } else if (name === 'URL' && !['Link', 'Image', 'Autolink', 'LinkReference'].includes(node.parent?.name)) {
        linkLabel(from, to, safeExternalHref(destination(node), true));
      } else if (name === 'HorizontalRule') {
        if (!showsSource(from, to)) styleLines(from, to, 'cm-live-rule');
        marker(from, to);
      }
    },
  });

  for (const [from, classes] of styledLines) {
    ranges.push(Decoration.line({ class: [...classes].join(' ') }).range(from));
  }
  return Decoration.set(ranges, true);
}

export function liveMarkdown(context) {
  function modifiedLink(event) {
    if (event.button !== 0 || !(event.metaKey || event.ctrlKey)) return null;
    return event.target.closest('[data-live-note], [data-live-href]');
  }

  function openModifiedLink(event, view) {
    const link = modifiedLink(event);
    const reference = link?.dataset.liveNote;
    if (reference) {
      context.onOpenNote?.(reference);
      return true;
    }
    const href = link?.dataset.liveHref;
    if (!href || !safeExternalHref(href)) return false;
    // The macOS launcher accepts link activations. WebKit classifies
    // window.open() as a different kind of navigation and drops it.
    const anchor = view.dom.ownerDocument.createElement('a');
    anchor.href = href;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.click();
    return true;
  }

  return [
    liveTables,
    ViewPlugin.fromClass(class {
      constructor(view) {
        this.decorations = buildDecorations(view, context);
      }

      update(update) {
        if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged
          || syntaxTree(update.startState) !== syntaxTree(update.state)) {
          this.decorations = buildDecorations(update.view, context);
        }
      }
    }, { decorations: plugin => plugin.decorations }),
    EditorView.domEventHandlers({
      mousedown(event) {
        return Boolean(modifiedLink(event));
      },
      click: openModifiedLink,
      contextmenu(event, view) {
        // macOS sends a context-menu event for Control + primary click.
        return event.ctrlKey && openModifiedLink(event, view);
      },
    }),
  ];
}
