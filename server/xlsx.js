import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { maxSpreadsheetSaveBytes } from '../src/spreadsheets.js'

const worker = fileURLToPath(new URL('./xlsx-worker.py', import.meta.url))
const MiB = 1024 * 1024
const problem = (status, message) => Object.assign(new Error(message), { status })

// The macOS LaunchAgent may not inherit the shell's PATH. Only the standard
// library is used, in isolated mode with site packages and startup hooks off.
function python() {
  const paths = [
    join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin'),
    '/opt/homebrew/bin', '/usr/local/bin', ...(process.env.PATH ?? '').split(delimiter), '/usr/bin',
  ]
  const names = process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3']
  for (const dir of paths.filter(isAbsolute)) {
    for (const name of names) {
      const path = join(dir, name)
      try {
        accessSync(path, constants.X_OK)
        return path
      } catch { /* Continue to the system Python. */ }
    }
  }
  throw problem(503, 'Для работы с XLSX нужен Python 3.9 или новее.')
}

// Limit simultaneous decoders when several cards first enter the viewport.
// No user-controlled filename, code or shell command is passed to the worker.
const waiting = []
let active = 0

async function run(action, bytes = Buffer.alloc(0), updates) {
  if (!Buffer.isBuffer(bytes)) throw problem(400, 'Не удалось прочитать файл XLSX.')
  if (bytes.length > 32 * MiB) throw problem(413, 'Размер файла XLSX не должен превышать 32 МБ.')
  if (active >= 2) await new Promise(resolve => waiting.push(resolve))
  else active++
  try {
    const result = await new Promise((resolve, reject) => {
      const child = execFile(python(), ['-I', '-S', '-B', '-X', 'utf8', worker, action], {
        timeout: 15_000, killSignal: 'SIGKILL', encoding: 'buffer', maxBuffer: 32 * MiB,
      }, (error, output, stderr) => {
        if (!error) return resolve(output)
        if (error.killed) return reject(problem(504, 'Таблица слишком долго открывается. Попробуй файл поменьше.'))
        if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          return reject(problem(413, 'Слишком большой объём данных в таблице.'))
        }
        try {
          const { status, message } = JSON.parse(stderr)
          if (Number.isInteger(status) && typeof message === 'string') return reject(problem(status, message))
        } catch { /* Hide interpreter diagnostics and local paths. */ }
        reject(problem(503, 'Не удалось запустить обработку XLSX. Проверь установку Python 3.9 или новее.'))
      })
      child.stdin.on('error', () => {}) // The worker can reject a header before reading the rest.
      if (updates) child.stdin.write(updates + '\n')
      child.stdin.end(bytes)
    })
    return action === 'read' || action === 'preview' ? JSON.parse(result) : result
  } finally {
    if (waiting.length) waiting.shift()()
    else active--
  }
}

export async function blankWorkbook() {
  return run('blank')
}

export async function readWorkbook(bytes, { preview = false } = {}) {
  return run(preview ? 'preview' : 'read', bytes)
}

async function applyEdits(bytes, changes, mode) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 5000) {
    throw problem(400, 'Выбери от 1 до 5000 ячеек для изменения.')
  }
  const updates = JSON.stringify(changes)
  if (Buffer.byteLength(updates) > maxSpreadsheetSaveBytes) {
    throw problem(413, 'Слишком большой объём изменений. Сохрани их в несколько приёмов.')
  }
  return run(mode, bytes, updates)
}

export async function editWorkbook(bytes, changes) {
  return applyEdits(bytes, changes, 'edit')
}

export async function editAndReadWorkbook(bytes, changes) {
  // Decode and validate the cell grid once, from the final bytes. Never
  // expose the staged archive if the full read or any size check fails.
  const updated = await applyEdits(bytes, changes, 'stage')
  return { updated, result: await readWorkbook(updated) }
}
