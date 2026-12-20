import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { createBoard } from './board.js'

const markerName = '.codex-canvas-workspace.json'
const workspaceId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

function problem(status, message) {
  return Object.assign(new Error(message), { status })
}

function within(parent, child) {
  const path = relative(parent, child)
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)
}

function titleOf(value) {
  if (typeof value !== 'string' || Array.from(value).length > 100 || !value.isWellFormed() || value.includes('\0')) {
    throw problem(400, 'Название доски должно содержать от 1 до 100 символов.')
  }
  const title = value.trim().replace(/\s+/gu, ' ').normalize('NFC')
  if (!title) throw problem(400, 'Название доски должно содержать от 1 до 100 символов.')
  return title
}

function directoryName(title) {
  const cleaned = title.replace(/[<>:"/\\|?*\p{Cc}]/gu, '-').replace(/^[. ]+|[. ]+$/gu, '')
  const name = Array.from(cleaned).slice(0, 60).join('') || 'Новая доска'
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name) ? `_${name}` : name
}

function identity(path) {
  const info = lstatSync(path)
  if (!info.isDirectory() || realpathSync(path).normalize('NFC') !== path.normalize('NFC')) {
    throw problem(409, 'Папка доски была перемещена или заменена.')
  }
  return info
}

function canonicalDestination(path) {
  let parent = path
  for (;;) {
    try {
      return join(realpathSync(parent), relative(parent, path))
    } catch (error) {
      const ancestor = dirname(parent)
      if (error.code !== 'ENOENT' || parent === ancestor) throw error
      parent = ancestor
    }
  }
}

function readWorkspace(path) {
  const info = identity(path)
  const marker = join(path, markerName)
  const stored = lstatSync(marker)
  if (!stored.isFile() || stored.size > 4096) return null
  const { id, title, version } = JSON.parse(readFileSync(marker, 'utf8')) ?? {}
  if (version !== 1 || typeof id !== 'string' || !workspaceId.test(id)) return null
  return { id, title: titleOf(title), root: path, info, running: new Set() }
}

export function createWorkspaceRegistry(vaultDirectory, workspaceDirectory) {
  const defaultBoard = createBoard(vaultDirectory)
  const root = defaultBoard.get().root
  const boards = new Map([['default', {
    id: 'default', title: 'Рабочая доска', root, board: defaultBoard, info: identity(root), running: new Set(),
  }]])
  let storage
  let storageInfo

  function getStorage(create) {
    if (storage) {
      const current = identity(storage)
      if (storageInfo.dev !== current.dev || storageInfo.ino !== current.ino) {
        throw problem(409, 'Папка дополнительных досок была перемещена или заменена.')
      }
      return storage
    }
    const path = canonicalDestination(workspaceDirectory)
    if (within(root, path) || within(path, root)) {
      throw problem(400, 'Дополнительные доски и рабочая доска должны храниться в отдельных папках.')
    }
    if (create) mkdirSync(path, { recursive: true })
    try {
      storageInfo = identity(path)
    } catch (error) {
      if (!create && error.code === 'ENOENT') return null
      throw error
    }
    storage = path
    return storage
  }

  const existingStorage = getStorage(false)
  if (existingStorage) {
    const duplicates = new Set()
    for (const entry of readdirSync(existingStorage, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      try {
        const workspace = readWorkspace(join(existingStorage, entry.name))
        if (!workspace || duplicates.has(workspace.id)) continue
        if (boards.has(workspace.id)) {
          boards.delete(workspace.id)
          duplicates.add(workspace.id)
          console.warn('Один идентификатор доски найден в нескольких папках:', workspace.id)
        } else {
          boards.set(workspace.id, workspace)
        }
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('Не удалось прочитать данные доски:', entry.name, error.message)
      }
    }
  }

  function info({ id, title, root }) {
    return { id, title, root }
  }

  function open(id) {
    const workspace = boards.get(id)
    if (!workspace) throw problem(404, 'Доска не найдена.')
    let current
    try {
      current = identity(workspace.root)
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        throw problem(409, 'Папка доски была перемещена или заменена.')
      }
      throw error
    }
    if (workspace.info.dev !== current.dev || workspace.info.ino !== current.ino) {
      throw problem(409, 'Папка доски была перемещена или заменена.')
    }
    workspace.board ??= createBoard(workspace.root)
    return workspace
  }

  function create(value) {
    const title = titleOf(value)
    const storage = getStorage(true)
    const name = directoryName(title)
    for (let suffix = 1; ; suffix += 1) {
      const path = join(storage, suffix === 1 ? name : `${name} ${suffix}`)
      try {
        mkdirSync(path)
      } catch (error) {
        if (error.code === 'EEXIST') continue
        throw error
      }
      const marker = join(path, markerName)
      try {
        const id = randomUUID()
        writeFileSync(marker, JSON.stringify({ version: 1, id, title }) + '\n', { flag: 'wx', mode: 0o600 })
        const root = realpathSync(path)
        const workspace = { id, title, root, info: identity(root), running: new Set() }
        boards.set(id, workspace)
        return info(workspace)
      } catch (error) {
        try { unlinkSync(marker) } catch {}
        try { rmdirSync(path) } catch {}
        throw error
      }
    }
  }

  return { list: () => Array.from(boards.values(), info), create, open }
}
