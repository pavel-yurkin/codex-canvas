import { dirname, relative, resolve } from 'node:path'
import { maxImageBytes, maxImageCount, maxTotalBytes, readLocalImage } from './images.js'

const maxSources = 12
const maxTextLength = 24_000
const maxSourceTextLength = 6_000
const contextHeader = 'Connected canvas sources (reference JSON):'

function clipText(value, limit) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length <= limit) return { text }
  return { text: text.slice(0, limit).toWellFormed().trimEnd(), truncated: true }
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
  const { root, nodes, edges } = board.get()
  const byId = new Map(nodes.map(node => [node.id, node]))
  const children = new Map()
  for (const node of nodes) {
    if (!node.parentId) continue
    if (!children.has(node.parentId)) children.set(node.parentId, [])
    children.get(node.parentId).push(node.id)
  }

  const queue = []
  const seen = new Set([chatId])
  function enqueue(id) {
    const node = byId.get(id)
    if (node && node.kind !== 'workspace' && !seen.has(id)) {
      seen.add(id)
      queue.push(id)
    }
  }
  for (const edge of edges) {
    if (edge.target === chatId) enqueue(edge.source)
  }

  const sources = []
  const images = []
  let remainingText = maxTextLength
  let remainingImageBytes = maxTotalBytes - uploads.reduce((sum, image) => sum + image.bytes.length, 0)
  for (let index = 0; index < queue.length && index < maxSources; index++) {
    const node = byId.get(queue[index])
    const kind = node.kind === 'frame' && node.imported ? 'folder' : node.kind
    const source = { kind, title: node.title }
    if (node.parentId && byId.has(node.parentId)) {
      source.folder = byId.get(node.parentId).title
    }
    const textLimit = Math.min(maxSourceTextLength, remainingText)
    switch (kind) {
      case 'frame': {
        const members = children.get(node.id) ?? []
        source.childCount = members.length
        members.forEach(enqueue)
        break
      }
      case 'sticky':
        Object.assign(source, clipText(node.text, textLimit))
        break
      case 'markdown':
        try {
          const { path, markdown } = board.getMarkdown(node.id)
          source.path = relative(chatFolder, resolve(root, path))
          Object.assign(source, clipText(markdown, textLimit))
        } catch {
          source.unavailable = true
        }
        break
      case 'chat':
        if (node.archived && node.artifactPath) {
          try {
            const { path, markdown } = board.getMarkdown(node.id)
            source.path = relative(chatFolder, resolve(root, path))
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
          source.path = relative(chatFolder, path)
        } catch {
          source.unavailable = true
        }
        break
      case 'image':
        try {
          const file = board.getCanvasFile(node.id)
          source.path = relative(chatFolder, file.absolute)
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
    text: sources.length
      ? `${contextHeader}\n${JSON.stringify({ sources, truncated: queue.length > sources.length })}`
      : '',
  }
}
