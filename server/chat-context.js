import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { linkedSources } from '../src/chat-sources.js'
import { address } from '../src/sheet-grid.js'
import { spreadsheetExtension } from '../src/spreadsheets.js'
import { decodeMarkdown, readMarkdownFile } from './canvas-items.js'
import { maxImageBytes, maxImageCount, maxTotalBytes, readLocalImage } from './images.js'
import { portablePath } from './folder-layout.js'
import { loadSpreadsheet } from './spreadsheets.js'

const textFile = /\.(?:txt|csv|tsv|json|jsonl|yaml|yml|toml|xml|html?|css|scss|js|mjs|jsx|ts|tsx|py|rb|rs|go|java|swift|cpp|hpp|c|h|sql|sh|vue|svelte|rst|tex)$/i
const maxTextLength = 24_000
const maxSourceTextLength = 6_000
const xlsxEditor = {
  command: [
    process.platform === 'win32' ? 'python' : 'python3', '-I', '-S', '-B', '-X', 'utf8',
    portablePath(fileURLToPath(new URL('./xlsx-worker.py', import.meta.url))),
  ],
}
export const contextHeader = 'Connected canvas sources (reference JSON):'

function clipText(value, limit) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length <= limit) return { text }
  return { text: text.slice(0, limit).toWellFormed().trimEnd(), truncated: true }
}

async function workbookPreview(board, id, limit) {
  if (!limit) return { truncated: true }
  const { sheets } = await loadSpreadsheet(board, id, true)
  let text = ''
  let truncated = false
  for (const { name, rows, cols, cells } of sheets) {
    if (text.length > limit) break
    if (rows > 8 || cols > 8) truncated = true
    text += (text ? '\n' : '') + 'Sheet ' + JSON.stringify(name)
    for (const [row, col, value, formula] of cells) {
      if (text.length > limit) break
      // Quote cell strings so leading "=" and embedded newlines stay literal.
      const cached = JSON.stringify(value)
      const content = formula && formula !== value ? formula + ' (cached ' + cached + ')' : formula || cached
      text += '\n' + address({ row, col }) + ' ' + content
    }
  }
  return { ...clipText(text, limit), ...(truncated ? { truncated } : {}) }
}

function recentTranscript(messages, limit) {
  const parts = []
  let remaining = limit
  let truncated = false
  for (let index = (messages?.length ?? 0) - 1; index >= 0; index--) {
    const message = messages[index]
    const role = message.role === 'user' ? 'User' : 'Codex'
    const { text, truncated: shortened } = clipText(
      `${role}: ${message.text || '[Image attachment]'}`, remaining,
    )
    if (text) parts.unshift(text)
    remaining -= text.length + 2
    if (shortened || remaining <= 0) {
      truncated = Boolean(shortened || index > 0)
      break
    }
  }
  return { text: parts.join('\n\n'), ...(truncated ? { truncated } : {}) }
}

// A frame contributes only cards on the board inside the frame. Never enumerate
// arbitrary files or follow other links from a linked card.
export async function collectLinkedContext(board, chatId, chatFolder, uploads, readDeferredChat) {
  const snapshot = board.get({ includeMessages: false })
  const { root } = snapshot
  const { nodes: linked, truncated, byId, children } = linkedSources(snapshot, chatId)
  // Capture the selected transcripts before the first await so they refer to
  // the same board revision as the links, even during a deferred history load.
  const nodes = linked.map(node => node.kind === 'chat' && !node.messages && board.getNode
    ? board.getNode(node.id) : node)
  const direct = new Set(snapshot.edges.filter(edge => edge.target === chatId).map(edge => edge.source))
  const sources = []
  const images = []
  let remainingText = maxTextLength
  let remainingImageBytes = maxTotalBytes - uploads.reduce((sum, image) => sum + image.bytes.length, 0)
  for (const node of nodes) {
    const kind = node.kind === 'frame' && node.imported ? 'folder' : node.kind
    const source = { kind, title: node.title }
    if (node.parentId && byId.has(node.parentId)) {
      source.folder = byId.get(node.parentId).title
    }
    const textLimit = Math.min(maxSourceTextLength, remainingText)
    switch (kind) {
      case 'frame': {
        source.childCount = children.get(node.id)?.length ?? 0
        break
      }
      case 'sticky':
        Object.assign(source, clipText(node.text, textLimit))
        break
      case 'link':
        source.url = node.url
        break
      case 'markdown':
        try {
          const { path, markdown } = board.getMarkdown(node.id)
          source.path = portablePath(relative(chatFolder, resolve(root, path)))
          Object.assign(source, clipText(markdown, textLimit))
        } catch {
          source.unavailable = true
        }
        break
      case 'chat':
        if (node.archived && node.artifactPath) {
          try {
            const { path, markdown } = board.getMarkdown(node.id)
            source.path = portablePath(relative(chatFolder, resolve(root, path)))
            source.summary = true
            Object.assign(source, clipText(markdown, textLimit))
            break
          } catch {
            // A missing archive can still supply context through its transcript.
          }
        }
        try {
          const messages = node.deferredHistory && readDeferredChat
            ? await readDeferredChat(node) : node.messages
          Object.assign(source, recentTranscript(messages, textLimit))
        } catch {
          source.unavailable = true
        }
        break
      case 'folder':
      case 'file':
        try {
          const path = kind === 'folder' ? board.getFolderPath(node.id) : board.getReferencePath(node.id).absolute
          source.path = portablePath(relative(chatFolder, path))
          // Keep indirect file references path-only.
          if (kind !== 'file' || !direct.has(node.id)) break
          if (spreadsheetExtension(path) === '.xlsx') {
            source.xlsxEditor = xlsxEditor
            try {
              Object.assign(source, await workbookPreview(board, node.id, textLimit))
            } catch {
              // A workbook without a readable preview is still a usable path.
              source.truncated = true
            }
          } else if (textFile.test(path)) {
            try {
              const { bytes } = readMarkdownFile(path, 512 * 1024)
              Object.assign(source, clipText(decodeMarkdown(bytes), textLimit))
            } catch (error) {
              if (error.status === 413) source.truncated = true
              else if (error.status !== 415) throw error
            }
          }
        } catch {
          source.unavailable = true
        }
        break
      case 'image':
        try {
          const file = board.getCanvasFile(node.id)
          source.path = portablePath(relative(chatFolder, file.absolute))
          if (uploads.length + images.length >= maxImageCount || remainingImageBytes <= 0) {
            source.truncated = true
            break
          }
          const { bytes } = await readLocalImage(file.absolute, dirname(file.absolute), root)
          if (bytes.length > maxImageBytes || bytes.length > remainingImageBytes) {
            source.truncated = true
            break
          }
          images.push(file.absolute)
          remainingImageBytes -= bytes.length
          source.imageAttachment = uploads.length + images.length
        } catch {
          source.unavailable = true
        }
        break
      default:
        source.unavailable = true
    }
    remainingText -= source.text?.length ?? 0
    sources.push(source)
  }

  return {
    images,
    sourceTitles: sources.map(source => source.title),
    text: sources.length
      ? `${contextHeader}\n${JSON.stringify({ sources, truncated })}`
      : '',
  }
}
