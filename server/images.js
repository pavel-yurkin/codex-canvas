import { constants } from 'node:fs'
import { open, realpath, stat, unlink } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

export const maxImageBytes = 8 * 1024 * 1024
export const maxTotalBytes = 15 * 1024 * 1024
const maxPreviewBytes = 25 * 1024 * 1024
export const maxImageCount = 5
const extensions = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
}

export const imageRequestAllowance = Math.ceil(maxTotalBytes / 3) * 4 + maxImageCount * 4
export const maxGeneratedResultLength = Math.ceil(maxPreviewBytes / 3) * 4

function problem(status, message) {
  return Object.assign(new Error(message), { status })
}

function rasterType(data) {
  if (data.length >= 24 && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    && data.toString('ascii', 12, 16) === 'IHDR') return 'image/png'
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length >= 13 && ['GIF87a', 'GIF89a'].includes(data.toString('ascii', 0, 6))) return 'image/gif'
  if (data.length >= 20 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp'
  }
  if (data.length >= 16 && data.toString('ascii', 4, 8) === 'ftyp') {
    const end = Math.min(data.readUInt32BE(0), data.length, 256)
    if (['avif', 'avis'].includes(data.toString('ascii', 8, 12))) return 'image/avif'
    for (let offset = 16; offset + 4 <= end; offset += 4) {
      if (['avif', 'avis'].includes(data.toString('ascii', offset, offset + 4))) return 'image/avif'
    }
  }
  return null
}

// A cached result may contain a full base64 image. Release it after the
// existing freshness window even if the user never opens another chat.
export function createGeneratedImageCache(codex) {
  const entries = new Map()
  const ttl = 20_000

  function remove(key) {
    clearTimeout(entries.get(key)?.timer)
    entries.delete(key)
  }

  async function get(workspaceId, threadId) {
    if (!threadId) return []
    const key = `${workspaceId}:${threadId}`
    const previous = entries.get(key)
    if (previous?.expires > Date.now()) return previous.items
    if (previous) remove(key)
    const items = codex.listGeneratedImages(threadId).then(results => {
      let remaining = maxGeneratedResultLength
      return results.flatMap(({ id, savedPath, result }) => {
        const source = typeof savedPath === 'string' ? savedPath : null
        const material = typeof result === 'string' && result.length <= remaining ? result : null
        remaining -= material?.length ?? 0
        return source || material ? [{ id, savedPath: source, result: material }] : []
      })
    })
    const timer = setTimeout(() => entries.delete(key), ttl)
    timer.unref()
    entries.set(key, { expires: Date.now() + ttl, items, timer })
    if (entries.size > 3) remove(entries.keys().next().value)
    try {
      return await items
    } catch (error) {
      if (entries.get(key)?.items === items) remove(key)
      throw error
    }
  }

  return { get, delete: (workspaceId, threadId) => remove(`${workspaceId}:${threadId}`) }
}

export function decodeGeneratedRaster(result) {
  if (typeof result !== 'string' || !result || result.length > maxGeneratedResultLength || result.length % 4) {
    return null
  }
  const bytes = Buffer.from(result, 'base64')
  if (bytes.length > maxPreviewBytes || bytes.toString('base64') !== result) return null
  const type = rasterType(bytes)
  return type ? { bytes, type } : null
}

export function parseImageUploads(images) {
  if (!Array.isArray(images)) throw problem(400, 'Ожидался список изображений.')
  if (images.length > maxImageCount) throw problem(413, 'К одному сообщению можно прикрепить до 5 изображений.')
  let total = 0
  return images.map(image => {
    const { name, data } = image ?? {}
    if (typeof name !== 'string' || typeof data !== 'string' || !data || data.length % 4) {
      throw problem(400, 'Не удалось прочитать прикреплённое изображение.')
    }
    if (data.length > Math.ceil(maxImageBytes / 3) * 4) {
      throw problem(413, 'Изображение должно быть не больше 8 МБ.')
    }
    const bytes = Buffer.from(data, 'base64')
    if (bytes.toString('base64') !== data) throw problem(400, 'Некорректные данные изображения.')
    if (bytes.length > maxImageBytes) throw problem(413, 'Изображение должно быть не больше 8 МБ.')
    total += bytes.length
    if (total > maxTotalBytes) throw problem(413, 'Суммарный размер изображений не должен превышать 15 МБ.')
    const type = rasterType(bytes)
    if (!type) throw problem(415, 'Прикрепи изображение PNG, JPEG, GIF, WebP или AVIF.')
    const label = name.split(/[\\/]/).at(-1).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 120)
    return { name: label || 'Изображение', bytes, type }
  })
}

export async function removeImageUploads(files) {
  await Promise.allSettled(files.map(({ file }) => unlink(file)))
}

export async function saveImageUploads(uploads, folder, chatFolder) {
  const saved = []
  try {
    for (const { name, bytes, type } of uploads) {
      const file = resolve(folder, randomUUID() + extensions[type])
      const handle = await open(file, 'wx', 0o600)
      const path = relative(chatFolder, file).split(sep).join('/')
      saved.push({ file, image: { name, path } })
      try {
        await handle.writeFile(bytes)
      } finally {
        await handle.close()
      }
    }
    return saved
  } catch (error) {
    await removeImageUploads(saved)
    throw error
  }
}

function isInside(root, file) {
  const path = relative(root, file)
  return Boolean(path) && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)
}

function localCandidates(reference, chatFolder, root) {
  if (typeof reference !== 'string' || !reference || reference.includes('\0') || reference.length > 4096) {
    throw problem(400, 'Укажи путь к локальному изображению.')
  }
  if (/^file:/i.test(reference)) {
    try {
      return [fileURLToPath(reference)]
    } catch {
      throw problem(400, 'Некорректный путь к локальному изображению.')
    }
  }
  if (!isAbsolute(reference) && /^[a-z][a-z0-9+.-]*:/i.test(reference)) {
    throw problem(400, 'Ожидался путь к локальному изображению.')
  }
  const names = [reference]
  try {
    const decoded = decodeURIComponent(reference)
    if (decoded !== reference && !decoded.includes('\0')) names.push(decoded)
  } catch {
    // A literal filename may contain a standalone percent sign.
  }
  return [...new Set(names.flatMap(name => isAbsolute(name)
    ? [name]
    : [resolve(chatFolder, name), resolve(root, name)]))]
}

async function readVerifiedFile(file, root) {
  const canonical = await realpath(file)
  if (!isInside(root, canonical)) return null
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants
  const handle = await open(canonical, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile()) return null
    const currentPath = await realpath(canonical)
    if (!isInside(root, currentPath)) return null
    const current = await stat(currentPath)
    if (info.dev !== current.dev || info.ino !== current.ino) return null
    if (info.size > maxPreviewBytes) throw problem(413, 'Изображение слишком большое для предпросмотра.')
    const bytes = Buffer.alloc(info.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    return bytes.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

export async function readLocalImage(reference, chatFolder, root) {
  for (const candidate of localCandidates(reference, chatFolder, root)) {
    if (!isInside(root, candidate)) continue
    const bytes = await readVerifiedFile(candidate, root).catch(error => {
      if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) return null
      throw error
    })
    if (!bytes) continue
    const type = rasterType(bytes)
    if (!type) throw problem(415, 'Этот файл не является поддерживаемым изображением.')
    return { bytes, type }
  }
  throw problem(404, 'Изображение не найдено в папке канваса.')
}
