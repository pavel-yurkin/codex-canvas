// Codex embeds a JSON payload between private-use delimiters. Never treat a
// partially streamed payload as a file reference.
const visualization = /\uE200visualize\uE202([^\uE200\uE201\r\n]*)(\uE201?)/gu;
const visualizationAt = new RegExp(visualization.source, 'uy');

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

export function chatPreviewText(text) {
  if (!text?.includes('\uE200')) return text;
  return text.replace(visualization, (_, payload, end) => {
    const path = end && visualizationPath(payload);
    return path ? 'Визуализация · ' + path.split('/').pop() : 'Визуализация';
  });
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
}
