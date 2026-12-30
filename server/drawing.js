import { randomUUID } from 'node:crypto'
import { constants, lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const drawingFile = '.orbiwise-drawing.json'
const kinds = new Set(['pen', 'marker', 'line', 'arrow', 'rectangle', 'ellipse'])
const limit = 16 * 1024 * 1024
const maxStrokes = 20_000
const validId = id => typeof id === 'string' && /^[a-z\d-]{1,64}$/iu.test(id)
const problem = (status, message) => Object.assign(new Error(message), { status })

function validate(items) {
  if (!Array.isArray(items) || items.length > maxStrokes) throw problem(400, 'Неверный список штрихов.')
  const ids = new Set()
  return items.map(item => {
    const { id, kind, color, width, points, at } = item ?? {}
    if (!validId(id) || ids.has(id) || !kinds.has(kind) || !Number.isSafeInteger(at)
      || typeof color !== 'string' || !/^#[a-f\d]{6}$/iu.test(color)
      || !Number.isFinite(width) || width < 1 || width > 64
      || !Array.isArray(points) || points.length < 2 || points.length > 40_000 || points.length % 2
      || (kind !== 'pen' && kind !== 'marker' && points.length !== 4)
      || !points.every(value => Number.isFinite(value) && Math.abs(value) <= 1e8)) {
      throw problem(400, 'Неверные параметры штриха.')
    }
    ids.add(id)
    return { id, kind, color, width, points, at }
  })
}

export function hasDrawing(root) {
  return Boolean(lstatSync(join(root, drawingFile), { throwIfNoEntry: false }))
}

export function readDrawing(root) {
  const file = join(root, drawingFile)
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (!info) return []
  if (!info.isFile() || info.nlink !== 1 || info.size > limit) {
    throw problem(409, 'Файл рисунка недоступен или больше 16 МБ.')
  }
  const bytes = readFileSync(file, { flag: constants.O_RDONLY | constants.O_NOFOLLOW })
  try {
    const data = JSON.parse(bytes)
    if (data.version === 1) return validate(data.strokes)
  } catch {
    // Refuse to overwrite invalid or newer versions of the file.
  }
  throw problem(409, 'Не удалось прочитать рисунок. Проверь файл ' + drawingFile + '.')
}

// Keep only the most recently written board in memory. An unchanged file
// needs no parsing or re-encoding of thousands of old points on each stroke.
let lastWrite
function stamp(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false, bigint: true })
  if (!stat) return null
  return [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs, stat.nlink].join('/')
}
function encode(stroke) {
  return { at: stroke.at, json: JSON.stringify(stroke) }
}

// Strokes are immutable. Replaying a request or drawing in another tab must
// not duplicate marks, resurrect unrelated strokes or overwrite the board.
export function patchDrawing(root, { add, remove }) {
  const strokes = validate(add)
  if (!Array.isArray(remove) || remove.length > maxStrokes || !remove.every(validId)) {
    throw problem(400, 'Неверный список удаляемых штрихов.')
  }
  if (realpathSync(root).normalize('NFC') !== root.normalize('NFC')) throw problem(409, 'Папка рисунка изменилась.')
  const file = join(root, drawingFile)
  const before = stamp(file)
  const next = new Map(before && lastWrite?.file === file && lastWrite.stamp === before
    ? lastWrite.items
    : readDrawing(root).map(stroke => [stroke.id, encode(stroke)]))
  for (const id of remove) next.delete(id)
  for (const stroke of strokes) {
    const old = next.get(stroke.id)
    const item = encode(stroke)
    if (old && old.json !== item.json) {
      throw problem(409, 'Штрих уже изменился в другой вкладке.')
    }
    next.set(stroke.id, item)
  }
  const encoded = [...next.values()].sort((a, b) => a.at - b.at).map(item => item.json)
  const data = '{"version":1,"strokes":[' + encoded.join(',') + ']}'
  if (next.size > maxStrokes || Buffer.byteLength(data) > limit) {
    throw problem(413, 'В рисунке может быть до 20 000 штрихов и 16 МБ данных.')
  }
  const temp = join(root, '.drawing-' + randomUUID() + '.tmp')
  try {
    writeFileSync(temp, data, { mode: 0o600, flag: 'wx' })
    if (stamp(file) !== before) throw problem(409, 'Файл рисунка изменился. Повтори сохранение.')
    renameSync(temp, file)
    lastWrite = { file, stamp: stamp(file), items: next }
  } finally {
    rmSync(temp, { force: true })
  }
  return { count: next.size }
}
