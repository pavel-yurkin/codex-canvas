import { constants, lstatSync, realpathSync, renameSync, unlinkSync } from 'node:fs'
import { open, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { isProjectSegment } from './canvas-items.js'
import { blankWorkbook, editAndReadWorkbook, readWorkbook } from './xlsx.js'
import { isSpreadsheet, maxSpreadsheetBytes, spreadsheetExtension, spreadsheetSize } from '../src/spreadsheets.js'

const problem = (status, message) => Object.assign(new Error(message), { status })
const conflict = () => problem(409, 'Таблица изменилась. Скопируй свои правки и обнови данные.')
const tooLarge = () => problem(413, 'Размер таблицы не должен превышать 32 МБ.')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

const revisions = new Map()
const maxRevisionBytes = 64 * 1024 * 1024
const maxRevisions = 120
const revisionKey = (absolute, version) => absolute + '\0' + version
let revisionBytes = 0

function rememberRevision(absolute, version, bytes) {
  const key = revisionKey(absolute, version)
  const previous = revisions.get(key)
  if (previous) revisions.delete(key)
  else revisionBytes += bytes.length
  revisions.set(key, previous ?? bytes)
  while (revisionBytes > maxRevisionBytes || revisions.size > maxRevisions) {
    const [oldest, removed] = revisions.entries().next().value
    revisionBytes -= removed.length
    revisions.delete(oldest)
  }
}

// Canvas and linked chats request the same 8×8 sample. Cache small samples
// only, keyed by actual content after each request's workspace/file checks.
const previews = new Map()
function rememberPreview(version, { sheets }) {
  if (previews.has(version)) return
  const inSample = ([row, col]) => row < 8 && col < 8
  const sample = sheets.map(({ name, rows, cols, cells, fills, showGridLines, cellFormats, formatCells }) => {
    const formats = formatCells?.filter(inSample)
    return {
      name, rows, cols, cells: cells.filter(inSample),
      ...(fills && { fills: fills.filter(inSample) }),
      ...(showGridLines === false && { showGridLines }),
      ...(formats?.length && {
        cellFormats: Object.fromEntries([...new Set(formats.map(([, , id]) => id))].map(id => [id, cellFormats[id]])),
        formatCells: formats,
      }),
    }
  })
  const json = JSON.stringify(sample)
  if (json.length > 65536) return
  if (previews.size >= 32) previews.delete(previews.keys().next().value)
  previews.set(version, json)
}

export function spreadsheetContent(extension, bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw problem(415, 'Не удалось прочитать таблицу.')
  if (bytes.length > maxSpreadsheetBytes) throw tooLarge()
  if (extension !== '.xlsx' || bytes.readUInt8(0) !== 80 || !bytes.includes('xl/workbook.xml')) {
    throw problem(415, 'Выбери книгу в формате XLSX.')
  }
  return bytes
}

function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs
}

async function source(board, id) {
  const node = board.getNode(id)
  if (!isSpreadsheet(node)) throw problem(404, 'Таблица не найдена.')
  const { absolute } = board.getReferencePath(id)
  const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat({ bigint: true })
    if (!info.isFile() || !sameFile(info, lstatSync(absolute, { bigint: true })) ||
      realpathSync(absolute).normalize('NFC') !== absolute.normalize('NFC')) throw conflict()
    if (info.size > maxSpreadsheetBytes) throw tooLarge()
    const bytes = Buffer.alloc(Number(info.size))
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) throw conflict()
      offset += bytesRead
    }
    if (!sameFile(info, await file.stat({ bigint: true }))) throw conflict()
    return { absolute, info, bytes }
  } finally { await file.close() }
}

function placement(input) {
  const { parentId = null, x, y, width = spreadsheetSize.width, height = spreadsheetSize.height } = input
  return { kind: 'file', parentId, x, y, width, height }
}

export async function createSpreadsheet(board, input, upload) {
  if (input.url !== undefined) throw problem(400, 'Для импорта выбери локальный файл XLSX.')
  let { title } = input
  const extension = '.xlsx'
  let bytes
  if (upload) {
    const { name } = input
    if (!spreadsheetExtension(name) || !isProjectSegment(name) || basename(name) !== name) {
      throw problem(415, 'Выбери файл XLSX.')
    }
    title = Array.from(name.slice(0, -extension.length)).slice(0, 100).join('')
    bytes = spreadsheetContent(extension, upload)
    rememberPreview(digest(bytes), await readWorkbook(bytes))
  } else {
    if (spreadsheetExtension(title)) title = title.slice(0, -extension.length).trim()
    bytes = await blankWorkbook()
  }
  return board().create({ ...placement(input), title: title ?? 'Новая таблица', extension, bytes })
}

export async function loadSpreadsheet(board, id, preview = false) {
  const { bytes } = await source(board, id)
  const version = digest(bytes)
  if (preview && previews.has(version)) return { sheets: JSON.parse(previews.get(version)), version }
  const result = await readWorkbook(bytes, { preview })
  rememberPreview(version, result)
  return { ...result, version }
}

export async function saveSpreadsheet(board, id, input) {
  const { version, changes, restoreVersion } = input ?? {}
  const restoring = Object.hasOwn(input ?? {}, 'restoreVersion')
  if (typeof version !== 'string' || !version) throw problem(400, 'Укажи текущую версию таблицы.')
  if (restoring && (typeof restoreVersion !== 'string' || !restoreVersion || Object.hasOwn(input, 'changes'))) {
    throw problem(400, 'Для восстановления укажи одну версию таблицы.')
  }
  if (!restoring && (!Array.isArray(changes) || !changes.length || changes.length > 5000)) {
    throw problem(400, 'Нужна версия таблицы и от 1 до 5000 правок.')
  }
  const { absolute, info, bytes } = await source(board(), id)
  if (input.url || version !== digest(bytes)) throw conflict()
  const restored = restoring ? revisions.get(revisionKey(absolute, restoreVersion)) : null
  if (restoring && !restored) throw problem(410, 'Эта версия таблицы больше недоступна.')
  const { updated, result } = restored
    ? { updated: restored, result: await readWorkbook(restored) }
    : await editAndReadWorkbook(bytes, changes)
  spreadsheetContent('.xlsx', updated)
  const temp = join(dirname(absolute), '.orbiwise-' + randomUUID() + '.tmp')
  try {
    await writeFile(temp, updated, { mode: Number(info.mode) & 0o777, flag: 'wx' })
    // Another tab, Excel or a board move could intervene during compression.
    // Recheck identity immediately before the atomic replacement.
    if (board().getReferencePath(id).absolute !== absolute || !sameFile(info, lstatSync(absolute, { bigint: true }))) throw conflict()
    renameSync(temp, absolute)
    rememberRevision(absolute, version, bytes)
  } finally {
    try { unlinkSync(temp) } catch (e) { if (e.code !== 'ENOENT') throw e }
  }
  const nextVersion = restoring ? restoreVersion : digest(updated)
  rememberPreview(nextVersion, result)
  return { ...result, version: nextVersion }
}
