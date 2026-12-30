import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

// Vite emits a flat assets folder with an eight-character URL-safe hash.
const versioned = /^\/assets\/[^/]+-[\w-]{8}\.(?:css|js|mp4|png|svg|ttf|webp|woff2?)$/u
const problem = (status, message) => Object.assign(new Error(message), { status })

async function openAsset(root, pathname) {
  try {
    const name = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).slice(1)
    if (!name || name.includes('\0') || name.includes('\\') || name.split('/').some(part => !part || part === '..' || part === '.')) {
      throw problem(404, 'Файл не найден.')
    }
    const file = resolve(await realpath(root), name)
    if (await realpath(file) !== file) throw problem(404, 'Файл не найден.')
    return await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (error) {
    if (error instanceof URIError || ['ENOENT', 'EISDIR', 'ENOTDIR', 'ELOOP'].includes(error.code)) {
      throw problem(404, pathname === '/' ? 'Сначала собери интерфейс командой pnpm build.' : 'Файл не найден.')
    }
    throw error
  }
}

// A media probe may ask for the first two bytes or the end of the MP4.
// Ignore unsupported units and multipart requests, serving the complete file.
function byteRange(header, size) {
  if (!/^bytes=/iu.test(header) || header.includes(',')) return null
  const match = /^bytes=(\d*)-(\d*)$/iu.exec(header)
  if (!match || !size) return false
  const [, from, to] = match
  const start = from ? Number(from) : Math.max(0, size - Number(to))
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1
  return start > end ? false : { start, end }
}

export async function serveBuild(req, res, pathname, root) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw problem(405, 'Метод не поддерживается.')
  const file = await openAsset(root, pathname)
  try {
    const info = await file.stat()
    if (!info.isFile()) throw problem(404, 'Файл не найден.')
    const { size } = info
    const type = mimeTypes[pathname === '/' ? '.html' : extname(pathname).toLowerCase()] ?? 'application/octet-stream'
    const headers = {
      'Content-Type': type,
      'Content-Length': size,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': versioned.test(pathname) ? 'public, max-age=31536000, immutable' : 'no-store',
    }
    let range = null
    if (type === 'video/mp4') {
      headers['Accept-Ranges'] = 'bytes'
      if (!req.headers['if-range']) range = byteRange(req.headers.range, size)
      if (range === false) {
        res.writeHead(416, { ...headers, 'Cache-Control': 'no-store', 'Content-Range': 'bytes */' + size, 'Content-Length': 0 })
        return res.end()
      }
      if (range) {
        headers['Content-Range'] = 'bytes ' + range.start + '-' + range.end + '/' + size
        headers['Content-Length'] = range.end - range.start + 1
      }
    }
    res.writeHead(range ? 206 : 200, headers)
    if (req.method === 'HEAD' || !size) return res.end()
    await pipeline(file.createReadStream({ ...range, autoClose: false }), res)
  } finally {
    await file.close()
  }
}
