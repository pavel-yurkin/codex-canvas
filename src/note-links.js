import { GFM, parser } from '@lezer/markdown';

const markdownExtension = /\.(?:md|markdown)$/iu;
const externalReference = /^(?:[a-z][a-z\d+.-]*:|[/\\]{2})/iu;
const parsedMarkdown = parser.configure(GFM);
const maxSuggestions = 40;
const ignoredMarkdown = new Set(['InlineCode', 'FencedCode', 'CodeBlock', 'HTMLBlock', 'CommentBlock',
  'HTMLTag', 'Comment', 'Image', 'LinkReference']);

function isEscaped(text, index) {
  let backslashes = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) backslashes += 1;
  return backslashes % 2 !== 0;
}

function unescapeMarkdown(text) {
  return text.replace(/\\([\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e])/g, '$1');
}

export function parseWikiLink(source) {
  if (!/^\[\[[^\[\]\r\n]+\]\]$/u.test(source)) return null;
  const end = source.length - 2;
  let aliasOffset = -1;
  for (let index = 2; index < end; index += 1) {
    if (source[index] === '|' && !isEscaped(source, index)) {
      aliasOffset = index;
      break;
    }
  }
  const target = unescapeMarkdown(source.slice(2, aliasOffset < 0 ? end : aliasOffset)).trim();
  if (!target) return null;
  const alias = aliasOffset < 0 ? '' : unescapeMarkdown(source.slice(aliasOffset + 1, end)).trim();
  return { target, label: alias || target, aliasOffset };
}

function destinationPath(reference) {
  return reference.trim().replace(/^<(.*)>$/u, '$1').split(/[?#]/u, 1)[0].trim();
}

function decodePath(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function isMarkdownFileLink(reference) {
  const destination = decodePath(destinationPath(reference));
  return !externalReference.test(destination) && markdownExtension.test(destination);
}

export function extractNoteLinks(markdown, tree = parsedMarkdown.parse(markdown), inlineUrls) {
  const references = new Set();
  const ignored = [];
  tree.iterate({
    enter(cursor) {
      const { name, from, to } = cursor;
      if (ignoredMarkdown.has(name)) {
        ignored.push({ from, to });
        return false;
      }
      if (name === 'Link') {
        const url = cursor.node.getChild('URL');
        if (url) {
          const value = unescapeMarkdown(markdown.slice(url.from, url.to)).replace(/^<(.*)>$/u, '$1');
          inlineUrls?.add(value);
          if (isMarkdownFileLink(value)) references.add(value);
          ignored.push({ from, to });
          return false;
        }
      }
    },
  });

  let cursor = 0;
  for (const match of markdown.matchAll(/\[\[[^\[\]\r\n]+\]\]/gu)) {
    const from = match.index;
    const to = from + match[0].length;
    while (cursor < ignored.length && ignored[cursor].to <= from) cursor += 1;
    if ((ignored[cursor] && ignored[cursor].from < to) || isEscaped(markdown, from)
      || (markdown[from - 1] === '!' && !isEscaped(markdown, from - 1))) continue;
    const parsed = parseWikiLink(match[0]);
    if (parsed) references.add(parsed.target);
  }
  return [...references];
}

function normalizePath(value) {
  const parts = [];
  for (const part of value.replaceAll('\\', '/').normalize('NFC').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join('/');
}

const withoutExtension = value => value.replace(markdownExtension, '');
const filename = value => value.slice(value.lastIndexOf('/') + 1);
const parent = value => value.slice(0, Math.max(0, value.lastIndexOf('/')));
const fold = value => value.normalize('NFC').toLowerCase();

function addTo(index, key, document) {
  const normalized = fold(key);
  if (!index.has(normalized)) index.set(normalized, []);
  index.get(normalized).push(document);
}

function matches(index, key, exactKey) {
  const options = index.get(fold(key)) ?? [];
  if (options.length < 2) return options;
  const exact = options.filter(document => exactKey(document) === key);
  return exact.length ? exact : options;
}

function referenceText(part) {
  return part.replace(/[%#?|\[\]\\]/gu, character => '%' + character.charCodeAt(0).toString(16).toUpperCase());
}

export function createNoteLinkIndex(documents) {
  const paths = new Map();
  const stems = new Map();
  const basenames = new Map();
  const titles = new Map();
  const seen = new Set();
  const indexed = [];
  for (const document of documents) {
    if (!document || typeof document.path !== 'string' || typeof document.title !== 'string' || seen.has(document.id)) continue;
    const path = normalizePath(document.path);
    if (!path || !markdownExtension.test(path)) continue;
    const item = { ...document, path };
    const stem = withoutExtension(path);
    seen.add(item.id);
    indexed.push(item);
    addTo(paths, path, item);
    addTo(stems, stem, item);
    addTo(basenames, filename(stem), item);
    addTo(titles, item.title.normalize('NFC'), item);
  }

  function resolveTarget(reference, sourcePath) {
    if (!reference || externalReference.test(reference) || reference.includes('\0')) return null;
    const normalized = reference.replaceAll('\\', '/').normalize('NFC');
    const explicitExtension = markdownExtension.test(normalized);
    const base = parent(sourcePath);
    const relative = normalizePath([base, normalized].filter(Boolean).join('/'));
    const rootPath = normalizePath(normalized);
    const explicitRelative = /^(?:\.\.?)(?:\/|$)/u.test(normalized);
    const candidates = normalized.startsWith('/') ? [rootPath]
      : explicitRelative ? [relative] : [relative, rootPath];
    for (const candidate of candidates) {
      if (!candidate) continue;
      const options = explicitExtension ? matches(paths, candidate, item => item.path)
        : matches(stems, candidate, item => withoutExtension(item.path));
      if (options.length) return options.length === 1 ? options[0] : null;
    }
    if (normalized.includes('/') || explicitRelative) return null;

    const bare = withoutExtension(normalized);
    const options = matches(basenames, bare, item => filename(withoutExtension(item.path)))
      .filter(item => !explicitExtension || fold(filename(item.path)) === fold(normalized));
    if (options.length) return options.length === 1 ? options[0] : null;
    if (explicitExtension) return null;
    const titleOptions = matches(titles, normalized, item => item.title.normalize('NFC'));
    const localTitles = titleOptions.filter(item => parent(item.path) === base);
    const filteredTitles = localTitles.length ? localTitles : titleOptions;
    return filteredTitles.length === 1 ? filteredTitles[0] : null;
  }

  function resolve(reference, sourcePath = '') {
    if (typeof reference !== 'string') return null;
    const raw = destinationPath(reference);
    const decoded = decodePath(raw);
    return resolveTarget(decoded, sourcePath) ?? (decoded === raw ? null : resolveTarget(raw, sourcePath));
  }

  let completions;
  function suggest(sourcePath, query = '') {
    // The server also uses this index to resolve edges, but never needs completions.
    completions ??= indexed.map(item => ({
      item, folder: parent(item.path), title: fold(item.title), path: fold(item.path),
    })).sort((a, b) => a.item.title.localeCompare(b.item.title, 'ru'));
    const search = fold(decodePath(query).trim());
    const folder = parent(sourcePath);
    const groups = [[], [], [], []];
    for (const entry of completions) {
      if (entry.item.path === sourcePath || !(entry.title.includes(search) || entry.path.includes(search))) continue;
      const priority = (entry.folder === folder ? 0 : 2) + (entry.title.startsWith(search) ? 0 : 1);
      groups[priority].push(entry.item);
      if (groups[0].length === maxSuggestions) break;
    }
    return groups.flat().slice(0, maxSuggestions).map(item => {
      const stem = withoutExtension(item.path);
      const short = referenceText(filename(stem));
      const fromRoot = referenceText(stem);
      const explicitPath = '/' + fromRoot;
      const reference = [short, fromRoot, explicitPath].find(candidate => resolve(candidate, sourcePath)?.id === item.id)
        ?? '/' + referenceText(item.path);
      return { id: item.id, title: item.title, path: item.path, reference };
    });
  }

  return { resolve, suggest };
}
