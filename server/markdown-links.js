import { hash } from 'node:crypto'
import { opendir, realpath } from 'node:fs/promises'
import { basename, extname, posix, resolve } from 'node:path'
import { GFM, parser } from '@lezer/markdown'
import { createNoteLinkIndex, extractNoteLinks } from '../src/note-links.js'
import { findNoteHeading } from '../src/note-preview.js'
import {
  decodeMarkdown, isProjectSegment, isVaultMarkdownPath, isVisibleVaultSegment, maxMarkdownBytes, readMarkdownFile,
  vaultMarkdownId, vaultPathKey,
} from './canvas-items.js'

const maxEntries = 20_000
const maxDocuments = 4_000
const maxIndexBytes = 24 * 1024 * 1024
const maxEdges = 30_000
const unavailablePath = new Set(['EACCES', 'ENOENT', 'ENOTDIR', 'ELOOP', 'EPERM'])
const markdownParser = parser.configure(GFM)

// Keep only the last scan (already bounded by document count and input bytes).
// Cache the parse, never the resolved edges or the files' locations.
let previousScan = new Map()

function parseNote(bytes) {
  const markdown = decodeMarkdown(bytes)
  const tree = markdown.includes('[') ? markdownParser.parse(markdown) : undefined
  // V8 can otherwise retain the entire note behind a short slice of its text.
  return structuredClone({
    heading: findNoteHeading(markdown, tree)?.heading ?? '',
    references: tree ? extractNoteLinks(markdown, tree) : [],
  })
}

async function* findVaultMarkdown(root, frames, project) {
  const pending = [{ directory: '', parentId: null }]
  let entries = 0
  while (pending.length && entries < maxEntries) {
    const { directory, parentId } = pending.pop()
    const folder = resolve(root, directory)
    try {
      const actual = await realpath(folder)
      if (actual.normalize('NFC') !== folder.normalize('NFC')) continue
      for await (const entry of await opendir(folder)) {
        entries += 1
        if (entries > maxEntries) return
        if (!(project ? isProjectSegment : isVisibleVaultSegment)(entry.name)) continue
        const path = posix.join(directory, entry.name)
        if (entry.isDirectory()) {
          if (project?.exclude.has(resolve(root, path))) continue
          project?.folders.push(path)
          pending.push({ directory: path, parentId: frames.get(vaultPathKey(path)) ?? parentId })
        } else if (entry.isFile() && isVaultMarkdownPath(path)) {
          yield { id: vaultMarkdownId(path), kind: 'markdown', title: basename(path, extname(path)), path, parentId }
        }
      }
    } catch (error) {
      if (!unavailablePath.has(error.code)) throw error
    }
  }
}

export async function collectMarkdownLinks(board, excludedRoots) {
  const { root, nodes } = board.get({ includeMessages: false })
  const project = excludedRoots && { exclude: new Set(excludedRoots), folders: [] }
  const sources = []
  const parsed = new Map()
  const reserved = new Set()
  const frames = new Map()
  const rawChatPaths = new Set(nodes.filter(node => node.kind === 'chat' && typeof node.path === 'string')
    .map(node => vaultPathKey(node.path)))
  let byteCount = 0
  let cachedReferences = 0

  function add(document) {
    if (!isVaultMarkdownPath(document.path) || rawChatPaths.has(vaultPathKey(document.path))
      || sources.length >= maxDocuments || byteCount >= maxIndexBytes) return
    try {
      const byteLimit = Math.min(maxMarkdownBytes, maxIndexBytes - byteCount)
      const { bytes } = readMarkdownFile(resolve(root, document.path), byteLimit)
      byteCount += bytes.length
      // Recheck the file and its contents even if the size and mtime are unchanged.
      const digest = hash('sha256', bytes)
      const note = parsed.get(digest) ?? previousScan.get(digest) ?? parseNote(bytes)
      // Unresolved references do not count towards the edge limit.
      if (!parsed.has(digest) && cachedReferences + note.references.length <= maxEdges) {
        cachedReferences += note.references.length
        parsed.set(digest, note)
      }
      sources.push({
        document: document.kind === 'markdown' ? { ...document, heading: note.heading } : document,
        references: note.references,
      })
    } catch (error) {
      if (![400, 404, 409, 413, 415].includes(error.status) && !unavailablePath.has(error.code)) throw error
    }
  }

  for (const { id, kind, title, path, parentId, archived, artifactPath } of nodes) {
    if (typeof path === 'string') reserved.add(vaultPathKey(path))
    if (typeof artifactPath === 'string') reserved.add(vaultPathKey(artifactPath))
    if (kind === 'frame' && typeof path === 'string') frames.set(vaultPathKey(path), id)
    else if (kind === 'markdown') add({ id, kind, title, path, parentId })
    else if (kind === 'chat' && archived && artifactPath) {
      add({ id, kind, title, parentId, path: artifactPath, artifactPath, archived: true })
    }
  }
  for await (const document of findVaultMarkdown(root, frames, project)) {
    if (!project && (sources.length >= maxDocuments || byteCount >= maxIndexBytes)) break
    if (!reserved.has(vaultPathKey(document.path))) add(document)
  }
  previousScan = parsed

  sources.sort((left, right) => left.document.path.localeCompare(right.document.path))
  const documents = sources.map(source => source.document)
  const folders = project?.folders
  const index = createNoteLinkIndex(documents)
  const edges = new Map()
  for (const { document, references } of sources) {
    for (const reference of references) {
      const target = index.resolve(reference, document.path)
      if (!target || target.id === document.id) continue
      const id = `markdown:${document.id}:${target.id}`
      edges.set(id, { id, source: document.id, target: target.id, kind: 'markdown' })
      if (edges.size >= maxEdges) return { documents, edges: [...edges.values()], folders }
    }
  }
  return { documents, edges: [...edges.values()], folders }
}
