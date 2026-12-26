import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { parseImageUploads } from './images.js'

export const maxMarkdownBytes = 2 * 1024 * 1024
const maxMarkdownBase64 = Math.ceil(maxMarkdownBytes / 3) * 4
export const canvasImportAllowance = Math.ceil(8 * 1024 * 1024 / 3) * 4
export const vaultMarkdownPrefix = 'file-'
export const workspaceIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

function problem(status, message) {
  return Object.assign(new Error(message), { status })
}

export function isVisibleVaultSegment(segment) {
  return Boolean(segment && !segment.startsWith('.') && segment.toLowerCase() !== 'chat_archive'
    && !/[\\\x00-\x1f\x7f]/u.test(segment))
}

export function isProjectSegment(segment) {
  return isVisibleVaultSegment(segment) && segment !== 'node_modules' && !segment.startsWith('chat-images-')
}

export function isVaultMarkdownPath(path) {
  return typeof path === 'string' && /\.(md|markdown)$/iu.test(path) && path.split('/').every(isVisibleVaultSegment)
}

export function vaultPathKey(path) {
  return path.normalize('NFC').toLowerCase()
}

export function vaultMarkdownId(path) {
  return vaultMarkdownPrefix + Buffer.from(path).toString('base64url')
}

export function vaultMarkdownPath(id) {
  if (!id.startsWith(vaultMarkdownPrefix) || id.length > 5500) return null
  const path = Buffer.from(id.slice(vaultMarkdownPrefix.length), 'base64url').toString('utf8')
  return isVaultMarkdownPath(path) && vaultMarkdownId(path) === id ? path : null
}

function fileTitle(filename, fallback) {
  const name = filename.split(/[\\/]/).at(-1).replace(/[\x00-\x1f\x7f]/g, '').trim()
  return Array.from(name.slice(0, name.length - extname(name).length)).slice(0, 100).join('').trim() || fallback
}

export function decodeMarkdown(bytes, { ignoreBOM = false } = {}) {
  try {
    const markdown = new TextDecoder('utf-8', { fatal: true, ignoreBOM }).decode(bytes)
    if (!markdown.includes('\0')) return markdown
  } catch {
    // Markdown on the board uses UTF-8.
  }
  throw problem(415, 'Markdown-файл должен содержать текст в UTF-8.')
}

export function parseCanvasImport({ kind, name, data, parentId, x, y, width, height, color }) {
  if (typeof name !== 'string' || typeof data !== 'string') {
    throw problem(400, 'Не удалось прочитать файл.')
  }
  const placement = { parentId, x, y, width, height, color }
  if (kind === 'image') {
    const [image] = parseImageUploads([{ name, data }])
    const extension = image.type === 'image/jpeg' ? '.jpg' : '.' + image.type.split('/')[1]
    return { kind, title: fileTitle(name, 'Изображение'), bytes: image.bytes, extension, ...placement }
  }
  if (kind !== 'markdown' || !/\.(md|markdown)$/iu.test(name)) {
    throw problem(415, 'Выбери изображение или файл Markdown.')
  }
  if (data.length > maxMarkdownBase64) {
    throw problem(413, 'Markdown-файл должен быть не больше 2 МБ.')
  }
  const bytes = Buffer.from(data, 'base64')
  if (bytes.toString('base64') !== data) {
    throw problem(400, 'Некорректные данные файла.')
  }
  if (bytes.length > maxMarkdownBytes) {
    throw problem(413, 'Markdown-файл должен быть не больше 2 МБ.')
  }
  return { kind, title: fileTitle(name, 'Заметка'), text: decodeMarkdown(bytes), ...placement }
}

export function readMarkdownFile(absolute, byteLimit = maxMarkdownBytes) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants
  const missing = () => problem(404, 'Markdown-файл не найден.')
  let file
  try {
    file = openSync(absolute, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    const info = fstatSync(file)
    const canonical = realpathSync(absolute)
    if (!info.isFile() || canonical.normalize('NFC') !== absolute.normalize('NFC')) throw missing()
    const current = statSync(canonical)
    if (current.dev !== info.dev || current.ino !== info.ino) throw missing()
    if (info.size > byteLimit) {
      throw problem(413, 'Markdown-файл должен быть не больше 2 МБ.')
    }
    const bytes = Buffer.alloc(info.size)
    let offset = 0
    while (offset < bytes.length) {
      const bytesRead = readSync(file, bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    return { bytes: bytes.subarray(0, offset), info }
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw missing()
    throw error
  } finally {
    if (file !== undefined) closeSync(file)
  }
}

export function readCanvasMarkdown(absolute) {
  return decodeMarkdown(readMarkdownFile(absolute).bytes)
}
