import { posix } from 'node:path'
import { GFM, parser } from '@lezer/markdown'
import { chatReference, linkedFile } from '../src/connections.js'
import { createNoteLinkIndex, extractNoteLinks } from '../src/note-links.js'
import { isProjectSegment, maxMarkdownBytes, vaultMarkdownPrefix } from './canvas-items.js'

const markdown = parser.configure(GFM)
const fileKinds = new Set(['markdown', 'file', 'image', 'chat'])
const pairKey = ([source, target]) => JSON.stringify([source, target])

// Several connectors (including one in each direction for a chat) can
// correspond to a single Markdown link. Never write into a chat transcript.
function indexBoard({ nodes, edges }) {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const pairs = new Map()
  for (const edge of edges) {
    let source = byId.get(edge.source)
    let target = byId.get(edge.target)
    if (source?.kind !== 'markdown') [source, target] = [target, source]
    if (source?.kind !== 'markdown' || !fileKinds.has(target?.kind) || source === target) continue
    const pair = [source.id, target.id]
    pairs.set(pairKey(pair), pair)
  }
  return { byId, pairs }
}

function filePath(node) {
  if (typeof node.path !== 'string' || !node.path.split('/').every(isProjectSegment)) {
    throw Object.assign(new Error('Файл недоступен для связи.'), { status: 409 })
  }
  return node.path
}

function linkFor({ byId }, [from, to], workspaceId) {
  const source = byId.get(from)
  const target = byId.get(to)
  if (source?.kind !== 'markdown' || from.startsWith(vaultMarkdownPrefix) || !fileKinds.has(target?.kind)) {
    throw Object.assign(new Error('Карточки для связи не найдены.'), { status: 409 })
  }
  const folder = posix.dirname('/' + filePath(source))
  const chat = target.kind === 'chat'
  const href = chat ? '?' + new URLSearchParams({ workspace: workspaceId, node: to })
    : posix.relative(folder, '/' + filePath(target)).split('/').map(segment =>
      encodeURIComponent(segment).replace(/[!'()*]/gu, char => '%' + char.charCodeAt(0).toString(16))).join('/')
  const title = target.title.replace(/\s+/gu, ' ').replace(/[\\[\]*_~`<>&|]/gu, '\\$&')
  return { href, line: `[${chat ? 'Чат · ' : ''}${title}](${href})` }
}

function isLink(tree, start, end) {
  const node = tree.resolveInner(start, 1).parent
  return node?.name === 'Link' && node.from === start && node.to === end
}

// A user-edited, quoted, duplicated or commented-out line is no longer ours.
// Scan once even when moving a whole folder, then edit from the end back.
function replaceLinks(text, changes, owned) {
  const pending = new Map()
  for (const change of changes) {
    if (!change.previousLine) continue
    pending.set(change.previousLine, change)
    owned.delete(pairKey(change.pair))
  }
  if (!pending.size) return text
  const tree = markdown.parse(text)
  const positions = new Map()
  for (const match of text.matchAll(/^\[.+$/gmu)) {
    const line = match[0]
    if (pending.has(line) && isLink(tree, match.index, match.index + line.length)) {
      positions.set(line, positions.has(line) ? null : match.index)
    }
  }
  for (const [line, start] of [...positions].reverse()) {
    if (start === null) continue
    const change = pending.get(line)
    const before = text.slice(0, start)
    const after = text.slice(start + line.length)
    if (change.line) {
      text = before + change.line + after
      owned.set(pairKey(change.pair), change.pair)
    } else if (!before) text = after.replace(/^(?:\r?\n){1,2}/u, '')
    else text = before.replace(/(?:\r?\n){1,2}$/u, '') + after
  }
  return text
}

function appendLinks(text, lines) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const trailing = text.endsWith('\n')
  const prefix = text ? text + (trailing ? eol : eol + eol) : ''
  const updated = prefix + lines.join(eol + eol) + (trailing ? eol : '')
  if (Buffer.byteLength(updated) > maxMarkdownBytes) {
    throw Object.assign(new Error('После вставки ссылки заметка превысит 2 МБ.'), { status: 413 })
  }
  // An unterminated code fence or HTML block would silently swallow links.
  if (!isLink(markdown.parse(updated), prefix.length, prefix.length + lines[0].length)) {
    throw Object.assign(new Error('Не удалось вставить ссылку. Проверь незакрытые блоки в конце заметки.'), { status: 409 })
  }
  return updated
}

// Record ownership separately in the board so files contain ordinary links.
// Hiding a card drops its arrows but intentionally keeps the document intact.
export function planCanvasLinks(previous, next, workspaceId, read) {
  const old = indexBoard(previous)
  const current = indexBoard(next)
  const owned = new Map((previous.generatedLinks ?? []).map(pair => [pairKey(pair), pair]))
  const edits = new Map()
  function edit(pair, change) {
    if (!edits.has(pair[0])) edits.set(pair[0], [])
    edits.get(pair[0]).push({ pair, ...change })
  }

  for (const [key, pair] of owned) {
    if (!pair.every(id => current.byId.has(id))) {
      owned.delete(key)
      continue
    }
    const remove = old.pairs.has(key) && !current.pairs.has(key)
    if (!remove && pair.every(id => old.byId.get(id) === current.byId.get(id))) continue
    const previousLine = linkFor(old, pair, workspaceId).line
    const line = remove ? null : linkFor(current, pair, workspaceId).line
    if (line !== previousLine) edit(pair, { previousLine, line })
  }
  for (const [key, pair] of current.pairs) {
    if (!old.pairs.has(key)) edit(pair, linkFor(current, pair, workspaceId))
  }

  const writes = []
  let noteIndex
  for (const [id, changes] of edits) {
    const original = read(id)
    let text = replaceLinks(original.markdown, changes, owned)
    const additions = changes.filter(change => !change.previousLine)
    if (additions.length) {
      const urls = new Set()
      const references = text.includes('[') ? extractNoteLinks(text, undefined, urls) : []
      if (references.length) noteIndex ??= createNoteLinkIndex(next.nodes.filter(node => node.kind === 'markdown'))
      const existing = new Set(references.map(reference => noteIndex.resolve(reference, original.path)?.id))
      const files = additions.map(({ pair }) => current.byId.get(pair[1]))
        .filter(node => node.kind === 'file' || node.kind === 'image')
      for (const url of urls) {
        const chat = chatReference(url)
        if (chat?.workspace === workspaceId) existing.add(chat.id)
        else if (files.length) existing.add(linkedFile(url, original.path, files)?.id)
      }
      const lines = []
      for (const { pair, href, line } of additions) {
        if (existing.has(pair[1]) || urls.has(href)) continue
        lines.push(line)
        owned.set(pairKey(pair), pair)
      }
      if (lines.length) text = appendLinks(text, lines)
    }
    if (text !== original.markdown) writes.push({ id, original, markdown: text })
  }
  return { writes, generatedLinks: [...owned.values()] }
}
