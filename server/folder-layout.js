import { readdirSync, realpathSync } from 'node:fs'
import { extname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { isPresentation, presentationSize } from '../src/presentations.js'
import { isSpreadsheet, spreadsheetSize } from '../src/spreadsheets.js'
import { isProjectSegment } from './canvas-items.js'

const dimensions = {
  frame: { width: 360, height: 210 },
  file: { width: 260, height: 110 },
  chat: { width: 260, height: 150 },
  markdown: { width: 320, height: 248 },
  image: { width: 320, height: 220 },
}
const order = ['frame', 'chat', 'markdown', 'image', 'file']
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif'])
const inaccessible = new Set(['EACCES', 'ENOENT', 'ENOTDIR', 'ELOOP', 'EPERM'])
const gap = 28
let titleOrder

export function inside(parent, child) {
  const relativePath = relative(parent, child)
  return !isAbsolute(relativePath) && relativePath !== '..' && !relativePath.startsWith(`..${sep}`)
}

export function portablePath(value) {
  return sep === '\\' ? value.replaceAll(sep, '/') : value
}

export function* folderEntries(root, excludedRoots = []) {
  const pending = ['']
  while (pending.length) {
    const folder = pending.pop()
    const absolute = join(root, folder)
    try {
      if (realpathSync(absolute).normalize('NFC') !== absolute.normalize('NFC')) continue
      for (const entry of readdirSync(absolute, { withFileTypes: true })) {
        if (!isProjectSegment(entry.name) || excludedRoots.some(path => inside(path, join(absolute, entry.name)))) continue
        if (!entry.isDirectory() && !entry.isFile()) continue
        const extension = extname(entry.name).toLowerCase()
        const kind = entry.isDirectory() ? 'frame' : /\.(md|markdown)$/iu.test(extension) ? 'markdown'
          : imageExtensions.has(extension) ? 'image' : 'file'
        const path = posix.join(folder, entry.name)
        const name = kind === 'markdown' || kind === 'image' ? entry.name.slice(0, -extension.length) : entry.name
        const label = name.trim() || entry.name.trim() || (entry.isDirectory() ? 'Папка' : 'Файл')
        const title = (label.length > 100 ? Array.from(label).slice(0, 100).join('') : label).normalize('NFC')
        yield { kind, title, path, imported: true }
        if (kind === 'frame') pending.push(path)
      }
    } catch (error) {
      if (!folder || !inaccessible.has(error.code)) throw error
    }
  }
}

export function pathKey(root, file) {
  return typeof file === 'string' ? resolve(root, file).normalize('NFC') : null
}

export function containingFolder(node) {
  if (node.workingDirectory !== undefined) return node.workingDirectory
  const path = node.artifactPath ?? node.path
  if (path === undefined) return ''
  const folder = posix.dirname(path)
  return folder === '.' ? '' : folder
}

export function overlaps(a, b) {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
    && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y
}

// Keep the fork on the same row if possible. Coordinates are relative to
// the containing frame, so only visible siblings can obstruct a position.
export function chatForkPosition(source, nodes) {
  const { x, y, width, height, parentId } = source
  const siblings = nodes.filter(node => !node.hidden && node.id !== source.id && node.parentId === parentId)
  const right = x + width + gap
  const candidates = [
    { x: right, y }, { x: x - width - gap, y },
    { x, y: y + height + gap }, { x, y: y - height - gap },
  ]
  for (const point of candidates) {
    if (parentId && (point.x < gap || point.y < 62)) continue
    const bounds = { ...point, width, height }
    if (!siblings.some(node => overlaps(bounds, node))) return point
  }
  // For a completely surrounded card, find the first free space to its right.
  const row = siblings.filter(node => node.y < y + height + gap && node.y + node.height + gap > y)
  let next = right
  for (const node of row.sort((a, b) => a.x - b.x)) {
    if (node.x >= next + width + gap) break
    next = Math.max(next, node.x + node.width + gap)
  }
  return { x: next, y }
}

export function fitFolderFrame(frame, children) {
  const width = children.reduce((size, node) => Math.max(size, node.x + node.width + gap), frame.width ?? dimensions.frame.width)
  const height = children.reduce((size, node) => Math.max(size, node.y + node.height + gap), frame.height ?? dimensions.frame.height)
  return width === frame.width && height === frame.height ? frame : { ...frame, width, height }
}

// Lay out new siblings below existing cards, using their actual sizes rather
// than treating every frame as a fixed-size tile.
export function placeFolderEntries(nodes, entries, nested) {
  if (!entries.length) return []
  titleOrder ??= new Intl.Collator(undefined, { numeric: true })
  const originX = nested ? 28 : 40
  const originY = nested ? 62 : 40
  const sized = entries.map(entry => ({ ...(isPresentation(entry) ? presentationSize
    : isSpreadsheet(entry) ? spreadsheetSize : dimensions[entry.kind]), ...entry }))
  const area = sized.reduce((sum, { width, height }) => sum + (width + gap) * (height + gap), 0)
  const rowWidth = sized.reduce((size, node) => Math.max(size, node.width), Math.max(nested ? 720 : 1200, Math.sqrt(area) * 1.4))
  let x = originX
  let y = nodes.reduce((bottom, node) => Math.max(bottom, node.y + node.height + gap), originY)
  let rowHeight = 0
  return sized.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)
    || titleOrder.compare(a.title, b.title) || a.id.localeCompare(b.id))
    .map(node => {
      if (x + node.width > originX + rowWidth) {
        x = originX
        y += rowHeight + gap
        rowHeight = 0
      }
      const placed = { ...node, x, y }
      x += node.width + gap
      rowHeight = Math.max(rowHeight, node.height)
      return placed
    })
}
