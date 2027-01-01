import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { linkedSources } from '../src/chat-sources.js'
import { createBoard, stateFileName } from './board.js'
import { isProjectSegment, workspaceIdPattern as workspaceId } from './canvas-items.js'
import { analyticsDetail, populateAnalyticsExample } from './analytics-example.js'
import { pathKey, portablePath } from './folder-layout.js'

const markerName = '.codex-canvas-workspace.json'
const projectMarker = 'project.json'
const unavailableDirectory = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'])

function problem(status, message) {
  return Object.assign(new Error(message), { status })
}

function within(parent, child) {
  const path = relative(parent, child)
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)
}

function usesFile({ board, running }, destination) {
  if (![...running.values()].some(Boolean)) return false
  const snapshot = board.get({ includeMessages: false })
  const byId = new Map(snapshot.nodes.map(node => [node.id, node]))
  const file = destination.normalize('NFC')
  function matches(node) {
    if (!node || node.kind === 'frame' || node.kind === 'folder') return false
    const sourcePath = node.kind === 'chat' ? node.artifactPath : node.path
    return typeof sourcePath === 'string' && relative(file, pathKey(snapshot.root, sourcePath)) === ''
  }
  for (const [id, turn] of running) {
    if (!turn) continue
    // Until collection starts the turn will use the current links. Afterwards
    // keep the selected cards and paths even if an arrow or a name changes.
    const sources = turn.sources ?? linkedSources(snapshot, id).nodes
    if (sources.some(node => matches(node) || matches(byId.get(node.id)))) return true
  }
  return false
}

function requireIdleFolders(folders) {
  if (folders.some(folder => folder.running.size)) {
    throw problem(409, 'Дождись завершения запросов Codex в затронутых папках.')
  }
}

// Other layouts can be opened or migrated between confirming a path and moving it.
function checkedFile(source) {
  const info = lstatSync(source)
  return () => {
    const current = lstatSync(source, { throwIfNoEntry: false })
    if (!current?.isFile() || current.dev !== info.dev || current.ino !== info.ino || realpathSync(source) !== source) {
      throw problem(409, 'Файл был перемещён или заменён. Обнови канвас.')
    }
    return source
  }
}

function moveChatFiles(base, files, moveToTrash) {
  if (!files.length) return
  if (files.length === 1) return moveToTrash(files[0]())

  // Trash a chat as one recoverable item, preserving transcript-relative links.
  const first = files[0]()
  const title = Array.from(basename(first).slice(0, -3)).slice(0, 40).join('')
  const bundle = mkdtempSync(join(base, 'Чат — ' + title + ' — '))
  const folders = new Set([bundle])
  const moved = []
  try {
    for (const checked of files) {
      const source = checked()
      const target = join(bundle, relative(base, source))
      const folder = dirname(target)
      if (!folders.has(folder)) {
        mkdirSync(folder, { recursive: true, mode: 0o700 })
        folders.add(folder)
      }
      renameSync(source, target)
      moved.push({ source, target })
    }
    moveToTrash(bundle)
  } catch (error) {
    for (const { source, target } of moved.reverse()) {
      try {
        if (lstatSync(source, { throwIfNoEntry: false })) throw problem(409, 'Путь уже занят.')
        renameSync(target, source)
      } catch (failure) {
        console.error('Не удалось вернуть файл чата из', target, failure.message)
      }
    }
    for (const folder of [...folders].reverse()) {
      try { rmdirSync(folder) } catch { /* Never discard a file that could not be restored. */ }
    }
    if (lstatSync(bundle, { throwIfNoEntry: false })) {
      throw problem(409, 'Не удалось вернуть все файлы. Проверь папку «' + bundle + '».')
    }
    throw error
  }
}

function titleOf(value) {
  if (typeof value !== 'string' || Array.from(value).length > 100 || !value.isWellFormed() || value.includes('\0')) {
    throw problem(400, 'Название папки должно содержать от 1 до 100 символов.')
  }
  const title = value.trim().replace(/\s+/gu, ' ').normalize('NFC')
  if (!title) throw problem(400, 'Название папки должно содержать от 1 до 100 символов.')
  return title
}

function directoryName(title) {
  const cleaned = title.replace(/[<>:"/\\|?*\p{Cc}]/gu, '-').replace(/^[. ]+|[. ]+$/gu, '')
  const name = Array.from(cleaned).slice(0, 60).join('') || 'Новая папка'
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name) ? `_${name}` : name
}

function identity(path) {
  const info = lstatSync(path)
  if (!info.isDirectory() || realpathSync(path).normalize('NFC') !== path.normalize('NFC')) {
    throw problem(409, 'Папка была перемещена или заменена.')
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
  const { id, version, parentWorkspaceId } = JSON.parse(readFileSync(marker, 'utf8')) ?? {}
  if (version !== 1 || typeof id !== 'string' || !workspaceId.test(id)) return null
  return { id, root: path, info, running: new Map(), parentWorkspaceId }
}

function readLayout(path) {
  let stored
  try { stored = lstatSync(path) } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  if (!stored.isFile()) throw problem(409, 'Файл состояния канваса должен быть обычным файлом.')
  return readFileSync(path, 'utf8')
}

function registrationContents(workspace) {
  const { root, info } = workspace
  return JSON.stringify({ version: 2, title: basename(root), root, dev: info.dev, ino: info.ino })
}

function markMigrated(workspace) {
  const directory = workspace.registration
  const temporary = join(directory, `.project-${randomUUID()}.tmp`)
  try {
    writeFileSync(temporary, registrationContents(workspace), { flag: 'wx', mode: 0o600 })
    renameSync(temporary, join(directory, projectMarker))
  } finally {
    try { unlinkSync(temporary) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  workspace.registrationVersion = 2
}

function openFolderBoard(workspace) {
  const options = { createDirectory: false, workspaceId: workspace.id }
  if (workspace.registrationVersion !== 1) return createBoard(workspace.root, options)
  const localFile = join(workspace.root, stateFileName)
  const local = readLayout(localFile)
  let previous = null
  try {
    previous = readLayout(join(workspace.registration, stateFileName))
  } catch (error) {
    if (local === null) throw error
    console.warn('Прежнюю раскладку не удалось прочитать. Открываем локальный канвас:', error.message)
  }
  const board = createBoard(workspace.root, { ...options, initialState: previous ?? undefined })
  if (previous !== null && (local ?? readLayout(localFile)) !== previous) {
    console.warn('В папке уже есть локальный канвас. Сохраняем его; прежняя раскладка остаётся в:', workspace.registration)
  }
  markMigrated(workspace)
  return board
}

export function createWorkspaceRegistry(vaultDirectory, workspaceDirectory) {
  const root = canonicalDestination(vaultDirectory)
  const boards = new Map()
  // Keep old links and parent IDs resolvable without initializing a board
  // or reading its contents when the launcher only needs the folder list.
  const legacy = { id: 'default', root, running: new Map() }
  try {
    legacy.info = lstatSync(root, { throwIfNoEntry: false })
    if (legacy.info?.isDirectory() && lstatSync(join(root, stateFileName), { throwIfNoEntry: false })?.isFile()) {
      boards.set(legacy.id, legacy)
    }
  } catch (error) {
    console.warn('Не удалось проверить прежнюю папку:', error.message)
  }
  let storage
  let storageInfo

  function getStorage(create) {
    if (storage) {
      const current = identity(storage)
      if (storageInfo.dev !== current.dev || storageInfo.ino !== current.ino) {
        throw problem(409, 'Папка хранения была перемещена или заменена.')
      }
      return storage
    }
    const path = canonicalDestination(workspaceDirectory)
    if (within(root, path) || within(path, root)) {
      throw problem(400, 'Основная папка и папка хранения должны быть отдельными каталогами.')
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

  function projectStorage(create) {
    const storage = getStorage(create)
    if (!storage) return null
    const path = join(storage, '.projects')
    if (create) mkdirSync(path, { recursive: true, mode: 0o700 })
    try {
      identity(path)
      return path
    } catch (error) {
      if (!create && error.code === 'ENOENT') return null
      throw error
    }
  }

  const savedProjects = projectStorage(false)
  if (savedProjects) {
    for (const entry of readdirSync(savedProjects, { withFileTypes: true })) {
      if (!entry.isDirectory() || !workspaceId.test(entry.name) || boards.has(entry.name)) continue
      const metadata = join(savedProjects, entry.name)
      try {
        const metadataInfo = identity(metadata)
        const marker = join(metadata, projectMarker)
        const file = lstatSync(marker)
        if (!file.isFile() || file.size > 16384) continue
        const saved = JSON.parse(readFileSync(marker, 'utf8'))
        if (![1, 2].includes(saved.version) || typeof saved.root !== 'string' || !isAbsolute(saved.root)) continue
        const current = identity(saved.root)
        if (current.dev !== saved.dev || current.ino !== saved.ino) continue
        if (saved.root === root || [...boards.values()].some(folder => folder.root === saved.root)) continue
        boards.set(entry.name, {
          id: entry.name, root: saved.root, info: current,
          registration: metadata, registrationInfo: metadataInfo, registrationVersion: saved.version, running: new Map(),
        })
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('Не удалось открыть сохранённую папку:', error.message)
      }
    }
  }

  function registeredRoots() {
    return new Map(Array.from(boards.values(), board => [board.root.normalize('NFC'), board]))
  }

  function info({ id, root, parentWorkspaceId }, roots = registeredRoots()) {
    const result = { id, title: basename(root), root, project: true }
    if (parentWorkspaceId !== id && boards.has(parentWorkspaceId)) {
      result.parentWorkspaceId = parentWorkspaceId
      return result
    }
    // Find the nearest registered ancestor even when a child was opened first.
    for (let folder = root; dirname(folder) !== folder;) {
      folder = dirname(folder)
      const parent = roots.get(folder.normalize('NFC'))
      if (!parent) continue
      result.parentWorkspaceId = parent.id
      result.pathFromParent = portablePath(relative(parent.root, root))
      break
    }
    return result
  }

  function list() {
    const roots = registeredRoots()
    return Array.from(boards.values(), board => info(board, roots))
  }

  function checkIdentity(path, expected) {
    let current
    try {
      current = identity(path)
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        throw problem(409, 'Папка была перемещена или заменена.')
      }
      throw error
    }
    if (expected.dev !== current.dev || expected.ino !== current.ino) {
      throw problem(409, 'Папка была перемещена или заменена.')
    }
  }

  function lookup(id, createLegacy) {
    let workspace = boards.get(id)
    if (!workspace && id === legacy.id && createLegacy) {
      if (!legacy.info) {
        if (canonicalDestination(root).normalize('NFC') !== root.normalize('NFC')) {
          throw problem(409, 'Папка была перемещена или заменена.')
        }
        mkdirSync(root, { recursive: true })
        legacy.info = identity(root)
      }
      workspace = legacy
    }
    if (!workspace) throw problem(404, 'Папка не найдена.')
    checkIdentity(workspace.root, workspace.info)
    if (workspace.registration) checkIdentity(workspace.registration, workspace.registrationInfo)
    return workspace
  }

  function open(id, { createLegacy = true } = {}) {
    const workspace = lookup(id, createLegacy)
    workspace.board ??= openFolderBoard(workspace)
    if (workspace === legacy) boards.set(id, workspace)
    return workspace
  }

  function readNode(id, nodeId) {
    const workspace = lookup(id, false)
    const board = workspace.board ?? createBoard(workspace.root, {
      createDirectory: false, createLayout: false, workspaceId: id,
    })
    return board.getNode(nodeId)
  }

  function attach(value) {
    if (typeof value !== 'string' || value.includes('\0') || !isAbsolute(value)) {
      throw problem(400, 'Укажи абсолютный путь к папке.')
    }
    let path
    let directory
    try {
      path = realpathSync(value)
      directory = identity(path)
    } catch (error) {
      if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code) || error.status === 409) {
        throw problem(400, 'Папка не найдена или недоступна.')
      }
      throw error
    }
    if (dirname(path) === path) throw problem(400, 'Выбери рабочую папку.')
    if (path.normalize('NFC') === root.normalize('NFC')) {
      legacy.info ??= directory
      return info(open(legacy.id))
    }
    const existing = [...boards.values()].find(board => board.root.normalize('NFC') === path.normalize('NFC'))
    if (existing) return info(open(existing.id))
    const storage = getStorage(true)
    if (path === storage || within(join(storage, '.projects'), path)) {
      throw problem(400, 'Выбери рабочую папку.')
    }
    const id = randomUUID()
    const registration = join(projectStorage(true), id)
    mkdirSync(registration, { mode: 0o700 })
    const workspace = { id, root: path, info: directory, registration,
      registrationInfo: identity(registration), registrationVersion: 2, running: new Map() }
    try {
      writeFileSync(join(registration, projectMarker), registrationContents(workspace), { flag: 'wx', mode: 0o600 })
      workspace.board = createBoard(path, { createDirectory: false, workspaceId: id })
    } catch (error) {
      try { unlinkSync(join(registration, projectMarker)) } catch {}
      try { rmdirSync(registration) } catch {}
      throw error
    }
    boards.set(id, workspace)
    return info(workspace)
  }

  function create(value, template) {
    if (template !== undefined && template !== 'analytics') throw problem(400, 'Неизвестный шаблон папки.')
    return createFolder(value, { populate: template === 'analytics' ? (board, id) => {
      populateAnalyticsExample(board)
      addWorkspaceLink(id, analyticsDetail, analyticsDetail.populate)
    } : undefined })
  }

  // Keep the hierarchy in the marker. Physical folders stay independent so
  // syncing the parent never imports a child's notes, threads or images.
  function addWorkspaceLink(parentId, { title, targetWorkspaceId, x, y, width, height, color }, populate) {
    const parent = open(parentId)
    let node
    function link(target) {
      node = parent.board.create({
        kind: 'workspace', title: Array.from(target.title).slice(0, 100).join(''),
        targetWorkspaceId: target.id, x, y, width, height, color,
      })
    }
    if (targetWorkspaceId === undefined) {
      createFolder(title, { parentWorkspaceId: parent.id, populate, link })
    } else {
      if (targetWorkspaceId === parent.id) throw problem(400, 'Выбери другую доску.')
      link(info(open(targetWorkspaceId, { createLegacy: false })))
    }
    return node
  }

  function createFolder(value, { parentWorkspaceId, populate, link }) {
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
      let newBoard
      let registered = false
      const id = randomUUID()
      try {
        const root = realpathSync(path)
        const board = createBoard(root, { createDirectory: false, workspaceId: id })
        if (board.get().nodes.length) throw problem(409, 'Папка уже содержит карточки.')
        newBoard = board
        const workspace = { id, root, info: identity(root), board, running: new Map(), parentWorkspaceId }
        writeFileSync(marker, JSON.stringify({ version: 1, id, title, parentWorkspaceId }) + '\n', { flag: 'wx', mode: 0o600 })
        registered = true
        boards.set(id, workspace)
        const result = info(workspace)
        populate?.(board, id)
        link?.(result)
        return result
      } catch (error) {
        if (registered) {
          boards.delete(id)
          try { unlinkSync(marker) } catch {}
        }
        // Only roll back cards added to the empty workspace by the template.
        if (newBoard) {
          for (const node of newBoard.get().nodes) {
            if (node.path) try { unlinkSync(join(path, node.path)) } catch {}
          }
          try { unlinkSync(join(path, stateFileName)) } catch {}
        }
        try { rmdirSync(path) } catch {}
        throw error
      }
    }
  }

  function trash(id, moveToTrash, nodeId) {
    const workspace = open(id, { createLegacy: false })
    const destination = nodeId ? workspace.board.getFolderPath(nodeId) : workspace.root
    trashPath(destination, moveToTrash, false)
  }

  function trashFile(id, moveToTrash, nodeId, expectedPath) {
    const workspace = open(id, { createLegacy: false })
    const destination = workspace.board.getTrashFilePath(nodeId, expectedPath)
    if (privateRoots(workspace.root).some(root => within(root, destination))) {
      throw problem(403, 'Этот файл нельзя удалить из Orbiwise.')
    }
    const checked = checkedFile(destination)
    trashPath(destination, () => moveToTrash(checked()), true)
  }

  function trashChat(id, moveToTrash, nodeId, expected) {
    const workspace = open(id, { createLegacy: false })
    const { base, files, attachments } = workspace.board.getTrashChat(nodeId, expected)
    const parents = [workspace]
    const sources = [...files]
    const excluded = privateRoots(workspace.root)
    for (const file of sources) {
      if (!within(base, file) || excluded.some(folder => within(folder, file))) {
        throw problem(403, 'Этот файл чата нельзя удалить из Orbiwise.')
      }
    }
    // Never use the archive exception to reach private data in a parent project.
    for (const parent of boards.values()) {
      if (parent !== workspace && !sources.some(file => within(parent.root, file))) continue
      if (!within(parent.root, base) || (parent.root !== base && !relative(parent.root, base).split(sep).every(isProjectSegment))) {
        throw problem(403, 'Файлы чата находятся в служебной папке.')
      }
      if (parent !== workspace) parents.push(parent)
    }
    const checked = sources.map(checkedFile)
    requireIdleFolders(parents)
    changeLayouts(parents, parent => parent.board.forgetChatFiles(files, parent === workspace ? nodeId : null),
      () => moveChatFiles(base, checked, moveToTrash))
    if (attachments) {
      try { rmdirSync(attachments) } catch { /* Keep directories with unrelated files. */ }
    }
  }

  function trashPath(destination, moveToTrash, isFile) {
    const container = storage ?? canonicalDestination(workspaceDirectory)
    if (within(destination, root) || within(destination, container) || within(join(container, '.projects'), destination)) {
      throw problem(403, isFile ? 'Этот файл нельзя удалить из Orbiwise.' : 'Эту папку нельзя удалить из Orbiwise.')
    }
    const ancestors = []
    const removed = []
    for (const folder of boards.values()) {
      if (within(destination, folder.root)) removed.push(folder)
      else if (within(folder.root, destination)) ancestors.push(folder)
    }
    if (isFile) {
      if (removed.length) throw problem(409, 'Файл заменил рабочую папку. Обнови канвас.')
      if (ancestors.some(folder => usesFile(folder, destination))) {
        throw problem(409, 'Файл входит в контекст активного запроса Codex. Дождись его завершения.')
      }
    } else {
      requireIdleFolders([...removed, ...ancestors])
    }
    changeLayouts(ancestors, parent => isFile ? parent.board.forgetFile(destination) : parent.board.forgetFolder(destination),
      () => moveToTrash(destination))
    for (const folder of removed) boards.delete(folder.id)
  }

  function changeLayouts(ancestors, change, move) {
    const parents = ancestors.map(folder => open(folder.id))
    const restore = []
    try {
      for (const parent of parents) {
        const undo = change(parent)
        if (undo) restore.push(undo)
      }
      move()
    } catch (error) {
      for (const undo of restore.reverse()) {
        try { undo() } catch (failure) { console.error('Не удалось восстановить раскладку папки:', failure.message) }
      }
      throw error
    }
  }

  function privateRoots(folder) {
    const container = storage ?? canonicalDestination(workspaceDirectory)
    return folder !== container && within(folder, container) ? [container] : []
  }

  function folders(id, path = '') {
    const { root } = lookup(id, false)
    if (typeof path !== 'string' || isAbsolute(path) || (path && !path.split('/').every(isProjectSegment))) {
      throw problem(400, 'Укажи относительный путь к подпапке.')
    }
    const folder = join(root, path)
    const excluded = privateRoots(root)
    if (!within(root, folder) || excluded.some(directory => within(directory, folder))) {
      throw problem(400, 'Укажи относительный путь к подпапке.')
    }
    function directoryInfo(directory) {
      try { return identity(directory) } catch (error) {
        if (error.status === 409 || unavailableDirectory.has(error.code)) return null
        throw error
      }
    }
    const parent = directoryInfo(folder)
    const notFound = () => problem(404, 'Подпапка не найдена или недоступна.')
    if (!parent) throw notFound()
    let entries
    try { entries = readdirSync(folder, { withFileTypes: true }) } catch (error) {
      if (unavailableDirectory.has(error.code)) throw notFound()
      throw error
    }
    const roots = registeredRoots()
    const children = []
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || !isProjectSegment(entry.name)) continue
      const directory = join(folder, entry.name)
      if (excluded.some(path => within(path, directory))) continue
      const current = directoryInfo(directory)
      if (!current) continue
      const record = roots.get(directory.normalize('NFC'))
      const workspaceId = record?.info.dev === current.dev && record.info.ino === current.ino ? record.id : undefined
      children.push({
        title: entry.name, root: directory, path: portablePath(relative(root, directory)),
        ...(workspaceId && { workspaceId }),
      })
    }
    checkIdentity(folder, parent)
    return children
  }

  return {
    legacyRoot: root,
    rootFor: id => lookup(id, false).root,
    list, create, open, readNode, attach, trash, trashFile, trashChat, addWorkspaceLink, privateRoots, folders,
  }
}
