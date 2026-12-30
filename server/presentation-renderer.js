import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants, existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { maxPresentationBytes, presentationExtension } from '../src/presentations.js'
import { presentationContent } from './canvas-items.js'

const MiB = 1024 * 1024
const runtime = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies')
const sandbox = '/usr/bin/sandbox-exec'
const filters = { '.pptx': 'Impress MS PowerPoint 2007 XML', '.ppt': 'MS PowerPoint 97', '.odp': 'impress8' }
const problem = (status, message) => Object.assign(new Error(message), { status })
const changed = () => problem(409, 'Файл изменился. Открой презентацию заново.')
const invalid = () => problem(422, 'Не удалось прочитать презентацию. Проверь формат файла и защиту паролем.')
const closed = () => problem(503, 'Просмотр презентаций остановлен.')

// LaunchAgents don't inherit the interactive shell's PATH.
function executable(name) {
  const dirs = [...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute),
    '/Applications/LibreOffice.app/Contents/MacOS', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin',
    join(runtime, 'bin/override')]
  let filename = name
  if (process.platform === 'win32') {
    // The console launcher waits for the conversion to complete.
    filename = name === 'soffice' ? 'soffice.com' : name + '.exe'
    if (name === 'soffice') {
      for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
        dirs.push(join(root, 'LibreOffice', 'program'))
      }
    }
  }
  for (const dir of dirs) {
    const path = join(dir, filename)
    try {
      accessSync(path, constants.X_OK)
      return path
    } catch { /* Try the next installation. */ }
  }
  throw problem(503, name === 'soffice' ? 'Для показа презентаций нужен LibreOffice. Можно открыть копию в PDF.'
    : 'Для показа слайдов нужен Poppler (pdfinfo и pdftoppm).')
}

// On macOS, deny network and access to personal files, and confine writes to
// this job. Always use an isolated Office profile with active content disabled.
const macProfile = `(version 1)
(allow default)
(deny network*)
(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders"))
(allow file-read-data (subpath (param "RUNTIME")) (subpath (param "WORK")))
(deny file-write*)
(allow file-write* (subpath (param "WORK")) (literal "/dev/null"))`
const settings = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting">
<prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
<prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop>
<prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
</item></oor:items>`

function run(dir, name, args, signal, input) {
  let bin = executable(name)
  if (process.platform === 'darwin' && existsSync(sandbox)) {
    args = ['-D', 'RUNTIME=' + runtime, '-D', 'WORK=' + dir, '-p', macProfile, bin, ...args]
    bin = sandbox
  }
  const opts = {
    cwd: dir, signal, timeout: name === 'soffice' ? 45_000 : 15_000, killSignal: 'SIGKILL',
    env: process.platform === 'win32'
      ? {
          ...process.env, HOME: dir, TMPDIR: dir, TEMP: dir, TMP: dir, LC_ALL: 'C',
        }
      : { HOME: dir, TMPDIR: dir, LC_ALL: 'C', PATH: '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin' },
    windowsHide: true,
    encoding: 'buffer', maxBuffer: name === 'pdftoppm' ? 18 * MiB : MiB,
  }
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, opts, (error, output) => {
      if (signal.aborted) return reject(closed())
      if (error?.killed) return reject(problem(504, 'Превышено время обработки презентации. Попробуй копию в PDF.'))
      if (error) return reject(invalid())
      resolve(output)
    })
    // Poppler can stop reading early on malformed or password-protected input.
    child.stdin?.on('error', () => {}).end(input)
  })
}

async function revision(path, stat) {
  try {
    stat ??= await lstat(path, { bigint: true })
    if (!stat.isFile() || (await realpath(path)).normalize('NFC') !== path.normalize('NFC')) throw invalid()
    if (stat.size > maxPresentationBytes) throw problem(413, 'Презентация больше 64 МБ.')
    if (!stat.size) throw invalid()
    return createHash('sha256').update([path, stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'))
      .digest('hex').slice(0, 32)
  } catch (error) {
    if (error.status) throw error
    throw problem(404, 'Файл презентации недоступен.')
  }
}

async function readBounded(path, version) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat({ bigint: true })
    if (!info.isFile() || info.size > 96 * MiB) throw invalid()
    if (version && await revision(path, info) !== version) throw changed()
    const bytes = Buffer.alloc(Number(info.size))
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset)
      if (!bytesRead) throw changed()
      offset += bytesRead
    }
    return bytes
  } finally { await file.close() }
}

async function prepare(path, version, dir, signal) {
  const ext = presentationExtension(path)
  let pdf = presentationContent(ext, await readBounded(path, version))
  if (ext !== '.pdf') {
    const profile = join(dir, 'office')
    await mkdir(join(profile, 'user'), { recursive: true })
    await writeFile(join(profile, 'user/registrymodifications.xcu'), settings)
    await writeFile(join(dir, 'deck' + ext), pdf)
    await run(dir, 'soffice', [
      '-env:UserInstallation=' + pathToFileURL(profile), '--headless', '--norestore', '--nologo',
      '--nodefault', '--nofirststartwizard', '--infilter=' + filters[ext],
      '--convert-to', 'pdf:impress_pdf_Export', '--outdir', dir, 'deck' + ext,
    ], signal)
    pdf = await readBounded(join(dir, 'deck.pdf'))
  }
  const info = await run(dir, 'pdfinfo', ['-'], signal, pdf)
  const count = Number(info.toString().match(/^Pages:\s+(\d+)\s*$/m)?.[1])
  if (!Number.isSafeInteger(count) || count < 1) throw invalid()
  if (await revision(path) !== version) throw changed()
  return { bytes: pdf, count }
}

export function createPresentationRenderer() {
  const controller = new AbortController()
  const { signal } = controller
  const cache = new Map()
  const jobs = new Map()
  const waiting = []
  const pages = []
  let active = 0
  let size = 0

  // Keep the PDF and requested PNGs in a single byte-bounded LRU. A slide
  // request never leaves an extracted document or Office profile on disk.
  async function cached(key, work, queue = waiting) {
    if (signal.aborted) throw closed()
    const hit = cache.get(key)
    if (hit) {
      cache.delete(key)
      cache.set(key, hit)
      return hit
    }
    if (jobs.has(key)) return jobs.get(key)
    if (jobs.size >= 96) throw problem(429, 'Много запросов на показ. Попробуй ещё раз.')
    const job = (async () => {
      if (active >= 2) await new Promise(resolve => queue.push(resolve))
      else active++
      let dir
      try {
        if (signal.aborted) throw closed()
        dir = await mkdtemp(join(await realpath(tmpdir()), 'orbiwise-render-'))
        const result = await work(dir)
        if (signal.aborted) throw closed()
        cache.set(key, result)
        size += result.bytes.length
        while (cache.size > 128 || size > 160 * MiB) {
          const first = cache.keys().next().value
          size -= cache.get(first).bytes.length
          cache.delete(first)
        }
        return result
      } catch (error) {
        throw error.status ? error : invalid()
      } finally {
        // A requested page holds the prepared PDF. Finish these before
        // converting more decks so queued requests don't retain large buffers.
        const next = pages.shift() ?? waiting.shift()
        if (next) next()
        else active--
        if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 2 })
      }
    })()
    jobs.set(key, job)
    try { return await job } finally { jobs.delete(key) }
  }

  async function document(path, expected) {
    if (!presentationExtension(path)) throw problem(415, 'Выбери PPTX, PPT, ODP или PDF.')
    const version = await revision(path)
    if (expected !== undefined && expected !== version) throw changed()
    const { bytes, count } = await cached(version, dir => prepare(path, version, dir, signal))
    return { version, count, bytes }
  }

  return {
    async describe(path) {
      const { version, count } = await document(path)
      return { count, version }
    },
    async slide(path, version, page, preview = false) {
      if (typeof version !== 'string' || !version) throw changed()
      if (!Number.isSafeInteger(page) || page < 1) throw problem(400, 'Неверный номер слайда.')
      const { bytes, count } = await document(path, version)
      if (page > count) throw problem(404, 'Слайд не найден.')
      const width = preview ? '640' : '1920'
      const image = await cached([version, page, width].join(':'), async dir => {
        const png = await run(dir, 'pdftoppm', [
          '-f', String(page), '-l', String(page), '-singlefile', '-png', '-scale-to', width, '-',
        ], signal, bytes)
        if (png.length < 24 || png.readUInt32BE() !== 0x89504e47) throw invalid()
        return { bytes: png }
      }, pages)
      return image.bytes
    },
    close() {
      controller.abort()
      cache.clear()
      return Promise.allSettled(jobs.values())
    },
  }
}
