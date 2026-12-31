import { GFM, parser } from '@lezer/markdown';

// Codex embeds a JSON payload between private-use delimiters. Never treat a
// partially streamed payload as a file reference.
const visualization = /\uE200visualize\uE202([^\uE200\uE201\r\n]*)(\uE201?)/gu;
const visualizationAt = new RegExp(visualization.source, 'uy');
const markTag = /^<(\/?)mark\s*>$/iu;
const previewMarkdown = parser.configure(GFM);
const browserCompletionPrefix = '::browser-complete{';
const browserCompletion = /^::browser-complete\{[ \t]*title[ \t]*=[ \t]*"(?:[^"\\\r\n]|\\[^\r\n])*"[ \t]*\}/u;

export function remarkHighlights() {
  return renderHighlights;
}

function renderHighlights(node) {
  if (!node.children) return;
  const children = [];
  const openings = [];
  for (const child of node.children) {
    const tag = child.type === 'html' ? markTag.exec(child.value) : null;
    if (tag && !tag[1]) openings.push(children.length);
    if (tag?.[1] && openings.length) {
      const start = openings.pop();
      const content = children.splice(start + 1);
      children[start] = { type: 'highlight', data: { hName: 'mark' }, children: content };
    } else {
      renderHighlights(child);
      children.push(child);
    }
  }
  node.children = children;
}

function visualizationPath(payload) {
  try {
    const path = JSON.parse(payload)?.path;
    if (typeof path === 'string' && path.length <= 4096 && /\.html?$/iu.test(path) && !/[\0\r\n]/u.test(path)) return path;
  } catch { /* Incomplete or invalid JSON is inert. */ }
  return null;
}

export function hasChatVisualization(text, path) {
  if (!path || !text) return false;
  for (const [, payload, end] of text.matchAll(visualization)) {
    if (end && visualizationPath(payload) === path) return true;
  }
  return false;
}

export function stripChatControls(text, streaming = false) {
  if (!text?.includes('::')) return text;
  let syntax;
  let start = 0;
  let visible = '';
  for (const match of text.matchAll(/^( {0,3})(::[^\r\n]*)(\r\n?|\n|$)/gmu)) {
    const [, indent, line, newline] = match;
    const control = line.trimEnd();
    const complete = browserCompletion.exec(control)?.[0];
    const partial = streaming && !newline && !complete &&
      (browserCompletionPrefix.startsWith(control) || control.startsWith(browserCompletionPrefix));
    if (complete !== control && !partial) continue;
    syntax ??= previewMarkdown.parse(text);
    // Require a top-level paragraph rather than code, a quote or a list continuation.
    const node = syntax.resolveInner(match.index + indent.length, 1);
    if (node.name !== 'Paragraph' || node.parent?.name !== 'Document') continue;
    visible += text.slice(start, match.index);
    start = match.index + match[0].length;
  }
  return start ? visible + text.slice(start) : text;
}

export function chatPreviewText(text, { assistant = true, streaming = false } = {}) {
  if (!text) return text;
  const visible = assistant ? stripChatControls(text, streaming) : text;
  const removedControls = visible !== text;
  text = visible;
  if (/<\/?mark\s*>/iu.test(text)) {
    let visible = '';
    let start = 0;
    // A compact preview can end before the closing tag. Only skip tags
    // parsed as markup so code spans and escaped angle brackets stay literal.
    previewMarkdown.parse(text).iterate({
      enter({ name, from, to }) {
        if (name !== 'HTMLTag' || !markTag.test(text.slice(from, to))) return;
        visible += text.slice(start, from);
        start = to;
      },
    });
    text = visible + text.slice(start);
  }
  if (text.includes('\uE200')) {
    text = text.replace(visualization, (_, payload, end) => {
      const path = end && visualizationPath(payload);
      return path ? 'Визуализация · ' + path.split(/[\\/]/u).pop() : 'Визуализация';
    });
  }
  return removedControls ? text.trim() : text;
}

// Read the original delimiters before Markdown consumes backslash escapes.
// As inline syntax these constructs leave fenced/inline code and URLs alone.
const formulas = new Map([
  ['\\(', { pattern: /\\\(([^\r\n]{1,8192}?)\\\)/uy, display: false }],
  ['\\[', { pattern: /\\\[([\s\S]{1,8192}?)\\\]/uy, display: true }],
  ['$$', { pattern: /\$\$([\s\S]{1,8192}?)\$\$/uy, display: true }],
  // Avoid pairing ordinary prices, e.g. "$10 and $20".
  ['$', { pattern: /\$(?![\s$])((?:\\\$|[^$\r\n]){1,8192}?)(?<!\s)\$(?![\d$])/uy, display: false }],
]);

function chatToken(source, offset, assistant) {
  if (source[offset] === '\uE200') {
    if (!assistant) return;
    visualizationAt.lastIndex = offset;
    const match = visualizationAt.exec(source);
    if (!match) return;
    const path = match[2] && visualizationPath(match[1]);
    return {
      length: match[0].length,
      name: 'orbis-visualization',
      path: path || '',
    };
  }
  const opener = source[offset] === '$' && source[offset + 1] !== '$' ? '$' : source.slice(offset, offset + 2);
  const syntax = formulas.get(opener);
  if (!syntax) return;
  syntax.pattern.lastIndex = offset;
  const match = syntax.pattern.exec(source);
  if (!match?.[1].trim()) return;
  return { length: match[0].length, name: 'orbis-formula', delimiter: opener.length, display: syntax.display };
}

export function remarkChatMarkup({ source, assistant, chatId, streaming }) {
  const syntax = {
    name: 'orbisChat',
    tokenize(effects, ok, nok) {
      const start = this.now().offset;
      const match = chatToken(source, start, assistant);
      if (!match) return nok;
      const token = effects.enter('orbisChat');
      token.embed = match;
      effects.enter('orbisLine');
      const consume = code => {
        if (this.now().offset === start + match.length) {
          effects.exit('orbisLine');
          effects.exit('orbisChat');
          return ok(code);
        }
        if (code === null) return nok(code);
        // Micromark splits multi-line tokens at a leaf event for each EOL.
        effects.consume(code);
        if (code < -2) {
          effects.exit('orbisLine');
          effects.enter('orbisLine');
        }
        return consume;
      };
      return consume;
    },
  };
  const data = this.data();
  (data.micromarkExtensions ??= []).push({ text: { 92: syntax, 36: syntax, 0xE200: syntax } });
  (data.fromMarkdownExtensions ??= []).push({
    enter: {
      orbisChat(token) {
        const { name, path, delimiter, display } = token.embed;
        // Markdown has already removed prefixes from list items and block quotes.
        const properties = name === 'orbis-visualization' ? { path, chatId, streaming }
          : { formula: this.sliceSerialize(token).slice(delimiter, -delimiter).trim(), display };
        this.enter({ type: 'orbisChat', data: { hName: name, hProperties: properties } }, token);
      },
    },
    exit: { orbisChat(token) { this.exit(token); } },
  });
  // Only matched inline HTML tokens become highlights. Escaped text, code,
  // attributes and other raw HTML keep Markdown's usual rendering.
  if (/<mark\s*>/iu.test(source)) return renderHighlights;
}
