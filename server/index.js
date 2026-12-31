import { execFile, execFileSync } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { currentModel } from '../src/chat-run-options.js'
import {
  canvasImportAllowance, isProjectSegment, maxMarkdownBytes, parseCanvasImport, parsePresentationImport, readCanvasMarkdown, vaultMarkdownPrefix,
} from './canvas-items.js'
import { createCodexBridge, modelSpeedTier, summaryFormatVersion } from './codex.js'
import { lockedChatIds } from './writer-locks.js'
import { collectLinkedContext } from './chat-context.js'
import { validateChatModel } from './chat-options.js'
import { chatTitleInput, cleanGeneratedTitle, fallbackChatTitle, needsChatTitle } from './chat-title.js'
import { sendChatVisualization } from './chat-visualization.js'
import { portablePath } from './folder-layout.js'
import { collectMarkdownLinks } from './markdown-links.js'
import { linkPreview, linkPreviewImage } from './link-preview.js'
import { isPresentation, maxPresentationBytes } from '../src/presentations.js'
import { createPresentationRenderer } from './presentation-renderer.js'
import { maxSpreadsheetBytes, maxSpreadsheetSaveBytes } from '../src/spreadsheets.js'
import { createSpreadsheet, loadSpreadsheet, saveSpreadsheet } from './spreadsheets.js'
import { hasDrawing, patchDrawing, readDrawing } from './drawing.js'
import { serveBuild } from './static-files.js'
import { createWorkspaceRegistry } from './workspaces.js'
import { chooseWindowsFolder, openWindowsCodexThread, openWindowsFolder, recycleWindowsItem, showWindowsItem } from './windows-shell.js'
import {
  createGeneratedImageCache, decodeGeneratedRaster, imageRequestAllowance,
  parseImageUploads, readLocalImage, removeImageUploads, saveImageUploads,
} from './images.js'

const port = Number(process.env.PORT ?? 4322)
const vaultRoot = resolve(process.env.CANVAS_VAULT_DIR ?? fileURLToPath(new URL('../canvas-workspace', import.meta.url)))
const buildRoot = fileURLToPath(new URL('../dist', import.meta.url))
const workspaces = createWorkspaceRegistry(vaultRoot, resolve(process.env.CANVAS_WORKSPACES_DIR ?? `${vaultRoot}-boards`))
const codex = createCodexBridge()
const presentations = createPresentationRenderer()
const hydratingChats = new WeakMap()
const catalogWrites = new WeakMap()
const activeChatTurns = new WeakMap()
const codexHome = resolve(process.env.CODEX_HOME ?? resolve(homedir(), '.codex'))
const generatedCache = createGeneratedImageCache(codex)
const openFinder = promisify(execFile)
const windows = process.platform === 'win32'
const maxBodySize = 512 * 1024
const maxMarkdownBodySize = maxBodySize + 6 * maxMarkdownBytes
const editableFields = ['title', 'parentId', 'x', 'y', 'width', 'height', 'archived', 'text', 'color', 'url', 'expectedPath']
class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function sendJson(res, status, value, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  })
  res.end(JSON.stringify(value))
}

async function readBody(req, maxSize, type) {
  const contentType = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
  if (contentType !== type) {
    throw new HttpError(415, type === 'application/json' ? 'Запрос должен содержать JSON.' : 'Ожидался файл.')
  }
  if (Number(req.headers['content-length']) > maxSize) {
    throw new HttpError(413, 'Запрос слишком большой.')
  }
  let length = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > maxSize) {
      req.resume()
      throw new HttpError(413, 'Запрос слишком большой.')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, length)
}

async function readJson(req, maxSize = maxBodySize) {
  const bytes = await readBody(req, maxSize, 'application/json')
  try {
    const data = JSON.parse(bytes.toString('utf8'))
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return data
    }
  } catch {
    // Both invalid JSON and a non-object body receive the same response.
  }
  throw new HttpError(400, 'Ожидался JSON-объект.')
}

function isLoopback(url) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
}

function requestUrl(req) {
  try {
    const host = new URL(`http://${req.headers.host}`)
    const origin = req.headers.origin && new URL(req.headers.origin)
    const isAllowedOrigin = !origin || (
      isLoopback(origin)
      && origin.protocol === 'http:'
      && (origin.port === host.port || origin.port === '5174')
    )
    const url = new URL(req.url, host)
    const rawPath = req.url.split('?', 1)[0]
    if (rawPath.startsWith('/api/workspaces/') && rawPath !== url.pathname) {
      throw new Error('Invalid workspace path')
    }
    if (isLoopback(host) && isAllowedOrigin && url.host === host.host) {
      return url
    }
  } catch {
    // Invalid host and origin headers are rejected along with non-local ones.
  }
  throw new HttpError(403, 'Канвас доступен только на этом компьютере.')
}

function getNode(board, id) {
  const node = board.getNode(id)
  if (!node) {
    throw new HttpError(404, 'Карточка не найдена.')
  }
  return node
}

function getChat(board, id) {
  const node = getNode(board, id)
  if (node.kind !== 'chat') {
    throw new HttpError(400, 'Эта карточка не является чатом.')
  }
  return node
}

function requireIdleChat(running, id) {
  if (running.has(id)) {
    throw new HttpError(409, 'Codex уже работает с этим чатом.')
  }
}

async function updateNode({ board, running }, id, input) {
  const patch = Object.fromEntries(editableFields.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]))
  function applyPatch() {
    const node = getNode(board, id)
    const changesFolder = ['parentId', 'title'].some(key => Object.hasOwn(patch, key) && patch[key] !== node[key])
    if (changesFolder && running.size > 0) {
      throw new HttpError(409, 'Дождись ответа Codex, прежде чем менять папки.')
    }
    return board.update(id, patch)
  }
  if (patch.title === undefined || getNode(board, id).kind !== 'chat') return applyPatch()
  return withThreadCatalog(board, async () => {
    const node = applyPatch()
    if (!node.threadId) return node
    try {
      await codex.renameThread(node.threadId, node.title)
      return node
    } catch {
      return { ...node, titleSyncError: 'Название сохранено в Orbiwise. Не удалось обновить его в Codex.' }
    }
  })
}

async function applyAutomaticChatTitle(board, node, { threadId, threadName, folder, context }) {
  const nativeTitle = typeof threadName === 'string'
    ? Array.from(threadName.replace(/[\p{Cc}]/gu, ' ').trim()).slice(0, 100).join('')
    : ''
  const existingTitle = nativeTitle !== node.title && nativeTitle
  const title = existingTitle || cleanGeneratedTitle(await codex.generateTitle({ threadId, folder, context }).catch(() => null))
    || fallbackChatTitle(context)
  const current = getChat(board, node.id)
  if (current.threadId !== threadId || current.title !== node.title || !needsChatTitle(current)) return current

  let updated
  try {
    updated = board.update(node.id, { title })
  } catch {
    // Title generation cannot turn a successfully saved answer into an error.
    return current
  }
  if (!existingTitle) await codex.renameThread(threadId, updated.title).catch(() => {})
  return updated
}

function chatUploads(text, images) {
  if (typeof text !== 'string') {
    throw new HttpError(400, 'Сообщение должно содержать текст.')
  }
  if (Buffer.byteLength(text) > maxBodySize) throw new HttpError(413, 'Сообщение слишком большое.')
  const uploads = parseImageUploads(images)
  if (!text.trim() && !uploads.length) {
    throw new HttpError(400, 'Напиши сообщение для Codex или прикрепи изображение.')
  }
  return uploads
}

async function sendChat(req, res, id, workspace) {
  const { board, running, id: workspaceId } = workspace
  const { text = '', images = [], model, effort, serviceTier, approvalPolicy = 'never', mode = 'default' } = await readJson(
    req, maxBodySize + imageRequestAllowance,
  )
  const uploads = chatUploads(text, images)
  validateChatModel(model, effort)
  if (serviceTier !== undefined && !['default', 'fast', 'ultrafast'].includes(serviceTier)) {
    throw new HttpError(400, 'Некорректный режим ускорения Codex.')
  }
  if (!['never', 'on-request'].includes(approvalPolicy)) {
    throw new HttpError(400, 'Некорректный режим подтверждений Codex.')
  }
  if (!['default', 'plan'].includes(mode)) {
    throw new HttpError(400, 'Некорректный режим работы Codex.')
  }
  const chat = getChat(board, id)
  requireIdleChat(running, id)
  const publish = event => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(`${JSON.stringify(event)}\n`)
    }
  }
  let turns = activeChatTurns.get(board)
  if (!turns) {
    turns = new Map()
    activeChatTurns.set(board, turns)
  }
  const turn = { publish, turnId: null, inputIndex: 0 }
  turns.set(id, turn)
  function closeSteering() {
    if (!turn.turnId) return
    turn.turnId = null
    publish({ type: 'turn', turnId: null })
  }
  async function finishSteering() {
    closeSteering()
    // The RPC can be accepted before completion while its response reaches us
    // afterwards. Keep the final conversation snapshot ordered on this stream.
    await turn.pending?.catch(() => {})
  }

  let attachments = []
  let accepted = false
  let submitted
  let threadId = chat.threadId
  running.add(id)
  try {
    let turnModel = model
    let serviceTierForTurn = serviceTier
    if (serviceTier && serviceTier !== 'default') {
      // Check the current catalog before persisting a message or its attachments.
      // Pin the selected model so a resumed thread cannot inherit an incompatible one.
      const selected = currentModel(await codex.listModels(), model)
      serviceTierForTurn = modelSpeedTier(selected, serviceTier)
      if (!serviceTierForTurn) {
        const name = serviceTier === 'ultrafast' ? 'Ultrafast' : 'Fast'
        throw new HttpError(400, `Ускорение ${name} недоступно для выбранной модели. Выбери другую модель или скорость.`)
      }
      turnModel = selected.model || selected.id
    }
    const hydrated = await hydrateProjectChat(workspace, id)
    const folder = board.getChatFolder(id)
    const getContext = previous => collectLinkedContext(board, id, folder, uploads, async node => {
      return codex.readThreadMessages(await readBoardThread(workspace, node))
    }, previous)
    if (uploads.length) {
      attachments = await saveImageUploads(uploads, board.getChatImageFolder(id), board.getChatTranscriptFolder(id))
    }
    const message = { role: 'user', text }
    if (attachments.length) message.images = attachments.map(({ image }) => image)
    const automatic = needsChatTitle(hydrated)
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    })
    const { text: answer, threadName, sourceTitles } = await codex.run({
      threadId,
      folder,
      title: automatic ? undefined : hydrated.title,
      prompt: text,
      getContext,
      model: turnModel,
      effort,
      serviceTierForTurn,
      approvalPolicy,
      mode,
      images: attachments.map(({ file }) => file),
      onThread: value => {
        threadId = value
        const linked = board.update(id, { threadId })
        const node = linked.deferredHistory ? board.hydrateThread(id, hydrated.messages) : linked
        publish({ type: 'thread', node })
      },
      onTurnStarted: turnId => {
        accepted = true
        submitted = board.appendMessage(id, { ...message, turnId })
        publish({ type: 'node', node: submitted })
        if (typeof turnId === 'string' && turnId) {
          turn.turnId = turnId
          turn.threadId = threadId
          publish({ type: 'turn', turnId })
        }
      },
      onTurnEnded: closeSteering,
      onText: text => publish({ type: 'delta', text }),
      onStatus: text => publish({ type: 'status', text }),
      onActivity: activity => publish({ type: 'activity', activity }),
      onApproval: approval => publish({ type: 'approval', approval }),
      onQuestion: question => publish({ type: 'question', question }),
    })
    await finishSteering()
    let updated = answer?.trim()
      ? board.appendMessage(id, { role: 'assistant', text: answer })
      : getNode(board, id)
    if (automatic && needsChatTitle(updated) && threadId) {
      const first = submitted.messages.find(entry => entry.role === 'user')
      const input = chatTitleInput(first.text, sourceTitles, Boolean(first.images?.length))
      publish({ type: 'status', text: 'Подбираем название чата…' })
      updated = await applyAutomaticChatTitle(board, updated, { threadId, threadName, folder, context: input })
    }
    publish({ type: 'done', node: updated })
  } catch (error) {
    await finishSteering()
    if (!res.headersSent) {
      throw error
    }
    if (error.code === 'CODEX_INTERRUPTED') {
      publish({ type: 'done', node: getNode(board, id), interrupted: true })
    } else {
      publish({ type: 'error', message: error.message || 'Не удалось получить ответ Codex.' })
    }
  } finally {
    if (!accepted) await removeImageUploads(attachments)
    if (threadId) generatedCache.delete(workspaceId, threadId)
    turns.delete(id)
    running.delete(id)
    if (res.headersSent && !res.destroyed) {
      res.end()
    }
  }
}

async function steerChat(req, res, id, workspace) {
  const { board, running } = workspace
  const { turnId, text = '', images = [] } = await readJson(req, maxBodySize + imageRequestAllowance)
  if (typeof turnId !== 'string' || !turnId.trim() || turnId.length > 128 || /[\x00-\x1f\x7f]/u.test(turnId)) {
    throw new HttpError(400, 'Укажи идентификатор текущего ответа Codex.')
  }
  const uploads = chatUploads(text, images)
  const chat = getChat(board, id)
  const turn = activeChatTurns.get(board)?.get(id)
  const ended = () => new HttpError(409, 'Этот ответ Codex больше не принимает уточнения.')
  if (chat.archived || !running.has(id) || !turn || turn.turnId !== turnId || turn.threadId !== chat.threadId) throw ended()
  if (turn.pending) throw new HttpError(409, 'Дождись отправки предыдущего уточнения.')

  async function submit() {
    let attachments = []
    let accepted = false
    try {
      if (uploads.length) {
        attachments = await saveImageUploads(uploads, board.getChatImageFolder(id), board.getChatTranscriptFolder(id))
      }
      if (turn.turnId !== turnId) throw ended()
      accepted = await codex.steer({ threadId: chat.threadId, turnId, prompt: text, images: attachments.map(({ file }) => file) })
      if (!accepted) throw ended()
      const inputIndex = ++turn.inputIndex
      try {
        const node = board.appendMessage(id, { role: 'user', text, turnId, inputIndex, images: attachments.map(({ image }) => image) })
        turn.publish({ type: 'node', node })
      } catch (error) {
        // Codex already accepted this input and may still need the attached
        // files. A local layout error must not prompt the user to send it twice.
        console.error('Не удалось сохранить уточнение в канвасе:', error.message)
        turn.publish({ type: 'status', text: 'Codex принял уточнение. Локальная история пока недоступна.' })
      }
    } finally {
      if (!accepted && attachments.length) await removeImageUploads(attachments)
    }
  }

  turn.pending = submit()
  try {
    await turn.pending
    sendJson(res, 200, { turnId })
  } finally {
    turn.pending = null
  }
}

function sendImage(res, { bytes, type }) {
  if (res.destroyed) return
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': bytes.length,
    'Content-Disposition': 'inline',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(bytes)
}

async function sendGeneratedImage(res, workspaceId, threadId, id) {
  const image = (await generatedCache.get(workspaceId, threadId)).find(item => item.id === id)
  if (!image) throw new HttpError(404, 'Изображение Codex не найдено.')
  const file = image.savedPath && await realpath(codexHome)
    .then(async home => {
      const root = resolve(home, 'generated_images')
      if (await realpath(root) !== root) return null
      return readLocalImage(image.savedPath, root, root)
    })
    .catch(() => null)
  const raster = file || decodeGeneratedRaster(image.result)
  if (!raster) throw new HttpError(404, 'Файл изображения Codex недоступен.')
  sendImage(res, raster)
}

function validateQuestionAnswers(answers) {
  const message = 'Укажи непустые ответы на вопросы Codex.'
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    throw new HttpError(400, message)
  }
  const entries = Object.entries(answers)
  if (!entries.length || entries.length > 12) throw new HttpError(400, message)
  const result = Object.create(null)
  for (const [questionId, answer] of entries) {
    if (!questionId.trim() || questionId.length > 128 || /[\x00-\x1f\x7f]/.test(questionId)
      || ['__proto__', 'prototype', 'constructor'].includes(questionId)
      || typeof answer !== 'string' || !answer.trim() || answer.length > 4000) {
      throw new HttpError(400, message)
    }
    result[questionId] = answer
  }
  return result
}

// A persistent fork can appear in thread/list before its Orbiwise card is
// committed. Don't let a folder refresh import a second card in that gap.
async function withThreadCatalog(board, operation) {
  const previous = catalogWrites.get(board) ?? Promise.resolve()
  const task = previous.then(operation)
  const settled = task.catch(() => {})
  catalogWrites.set(board, settled)
  try {
    return await task
  } finally {
    if (catalogWrites.get(board) === settled) catalogWrites.delete(board)
  }
}

async function forkChat(req, res, id, workspace) {
  const { board, running } = workspace
  await readJson(req)
  const original = getChat(board, id)
  if (original.archived) throw new HttpError(409, 'Сначала верни чат в работу.')
  requireIdleChat(running, id)
  running.add(id)
  try {
    const result = await withThreadCatalog(board, async () => {
      const source = await hydrateProjectChat(workspace, id)
      const title = board.checkChatFork(id)
      const threadId = source.threadId
        ? await codex.forkThread({ threadId: source.threadId, folder: board.getChatFolder(id), title, hasThread: board.hasThread })
        : undefined
      let fork
      try {
        fork = board.forkChat(id, { title, threadId })
      } catch (error) {
        if (threadId) await codex.discardFork(threadId)
        throw error
      }
      if (threadId) codex.commitFork(threadId)
      if (original.deferredHistory) fork.source = board.getNode(id)
      return fork
    })
    if (!res.destroyed) sendJson(res, 201, result)
  } finally {
    running.delete(id)
  }
}

async function convertChat(req, res, id, workspace) {
  const { board, running } = workspace
  await readJson(req)
  getChat(board, id)
  requireIdleChat(running, id)
  running.add(id)
  try {
    const chat = await hydrateProjectChat(workspace, id)
    if (chat.messages.length === 0) {
      throw new HttpError(400, 'Отправь хотя бы одно сообщение, чтобы создать Markdown-заметку.')
    }
    let node
    if (
      chat.artifactPath && chat.artifactMessageCount === chat.messages.length
      && chat.artifactFormatVersion === summaryFormatVersion
    ) {
      try {
        node = board.archiveChat(id, { formatVersion: summaryFormatVersion })
      } catch (error) {
        if (error.status !== 404) throw error
      }
    }
    if (!node) {
      const markdown = await codex.summarize({
        threadId: chat.threadId,
        folder: board.getChatFolder(id),
        title: chat.title,
        messages: chat.messages,
      })
      node = board.archiveChat(id, { markdown, formatVersion: summaryFormatVersion })
    }
    if (!res.destroyed) sendJson(res, 200, node)
  } finally {
    running.delete(id)
  }
}

async function exportChat(req, res, id, workspace) {
  const { board, running } = workspace
  await readJson(req)
  getChat(board, id)
  requireIdleChat(running, id)
  running.add(id)
  try {
    await hydrateProjectChat(workspace, id, { refresh: true })
    if (!res.destroyed) sendJson(res, 201, board.saveChatTranscript(id))
  } finally {
    running.delete(id)
  }
}

async function finderPath(boardRoot, candidate) {
  let actual
  try {
    actual = await realpath(candidate)
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null
    throw error
  }
  const inside = relative(boardRoot, actual)
  if (isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`)) {
    throw new HttpError(403, 'Этот путь находится за пределами папки доски.')
  }
  return actual
}

async function openLocalPath(path, select = false) {
  if (!windows) return openFinder('/usr/bin/open', select ? ['-R', path] : [path])
  try {
    await (select ? showWindowsItem(path) : openWindowsFolder(path))
  } catch {
    throw new HttpError(500, 'Не удалось открыть путь в Проводнике.')
  }
}

async function openCodexThread({ id, threadId }, running) {
  if (!threadId) throw new HttpError(409, 'У чата пока нет связанной сессии Codex.')
  if (typeof threadId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(threadId) || threadId.toLowerCase() === 'new') {
    throw new HttpError(409, 'У чата недействительный идентификатор Codex.')
  }
  if (!windows && process.platform !== 'darwin') {
    throw new HttpError(501, 'Открытие приложения Codex доступно на Windows и macOS.')
  }
  const uri = 'codex://threads/' + threadId
  async function open() {
    try {
      await (windows ? openWindowsCodexThread(uri) : openLocalPath(uri))
    } catch {
      throw new HttpError(500, 'Не удалось открыть чат в приложении Codex.')
    }
    return { opened: 'codex' }
  }
  if (!windows) return open()

  requireIdleChat(running, id)
  running.add(id)
  try {
    return await codex.handoffThread(threadId, open)
  } finally {
    running.delete(id)
  }
}

async function reveal(req, res, { board, root: boardRoot, running }) {
  const { id, artifact } = await readJson(req)
  if (!windows && process.platform !== 'darwin') {
    throw new HttpError(501, 'Открытие папки доступно на Windows и macOS.')
  }
  const node = id ? getNode(board, id) : null
  if (node?.kind === 'folder' || node?.kind === 'file') {
    const { absolute } = board.getReferencePath(id)
    await openLocalPath(absolute, true)
    return sendJson(res, 200, { path: absolute })
  }
  const nodePath = node?.archived && artifact !== false ? node.artifactPath ?? node.path : node?.path
  const candidate = nodePath ? resolve(boardRoot, nodePath) : node ? null : boardRoot
  const path = candidate && await finderPath(boardRoot, candidate)
  if (path) {
    await openLocalPath(path, Boolean(node && node.kind !== 'frame'))
    return sendJson(res, 200, { path })
  }
  if (node?.kind === 'chat') {
    const folder = candidate && await finderPath(boardRoot, dirname(candidate))
    if (folder) {
      await openLocalPath(folder)
      return sendJson(res, 200, { path: folder })
    }
    if (node.threadId) return sendJson(res, 200, await openCodexThread(node, running))
  }
  throw new HttpError(404, 'Папка элемента не найдена.')
}

function pathWithin(root, path) {
  const inside = relative(root, path)
  return !isAbsolute(inside) && inside !== '..' && !inside.startsWith(`..${sep}`)
}

async function projectChat(root, thread, excludedRoots, directories) {
  if (typeof thread?.id !== 'string' || !/^[\w-]{1,128}$/u.test(thread.id)
    || typeof thread.cwd !== 'string' || !isAbsolute(thread.cwd)) return null
  let actual = directories?.get(thread.cwd)
  if (actual === undefined) {
    actual = await finderPath(root, thread.cwd).catch(error => {
      if ([403, 404].includes(error.status) || ['EACCES', 'EPERM', 'ELOOP'].includes(error.code)) return null
      throw error
    })
    directories?.set(thread.cwd, actual)
  }
  if (!actual || excludedRoots.some(path => pathWithin(path, actual))) return null
  const folder = relative(root, actual)
  if (folder && !folder.split(sep).every(isProjectSegment)) return null
  const preview = typeof thread.preview === 'string'
    ? Array.from(thread.preview.replace(/[\u0000-\u001f\u007f]+/gu, ' ').trim()).slice(0, 360).join('')
    : ''
  const label = (typeof thread.name === 'string' && thread.name.trim()) || preview || 'Чат Codex'
  const title = Array.from(label.replace(/[\u0000-\u001f\u007f]+/gu, ' ').trim()).slice(0, 100).join('')
  return { id: thread.id, title: title || 'Чат Codex', folder: portablePath(folder), updatedAt: thread.updatedAt, preview }
}

async function readBoardThread({ root }, node) {
  const thread = await codex.readThread(node.threadId)
  if (thread?.id !== node.threadId) throw new HttpError(404, 'Этот чат больше не относится к выбранной папке.')
  const excludedRoots = workspaces.privateRoots(root)
  const chat = await projectChat(root, thread, excludedRoots)
  if (chat && (node.workingDirectory === undefined || chat.folder === node.workingDirectory)) return thread

  // Renaming a folder can leave the stored Codex cwd pointing at its old
  // location until the next turn. Keep history reachable for this known card.
  const { cwd } = thread
  if (!chat && typeof cwd === 'string' && isAbsolute(cwd) && pathWithin(root, cwd)
    && relative(root, cwd).split(sep).every(isProjectSegment) && !excludedRoots.some(path => pathWithin(path, cwd))) {
    const missing = await realpath(cwd).then(() => false, error => error.code === 'ENOENT')
    if (missing) return thread
  }
  throw new HttpError(404, 'Этот чат больше не относится к выбранной папке.')
}

// Folder cards store only thread metadata. Read the native history on demand
// and share concurrent requests, leaving the workspace files alone.
async function hydrateProjectChat(workspace, id, { refresh = false } = {}) {
  const { board } = workspace
  const node = getChat(board, id)
  if (!node.threadId || (!node.deferredHistory && !refresh)) return node
  let requests = hydratingChats.get(board)
  if (!requests) {
    requests = new Map()
    hydratingChats.set(board, requests)
  }
  if (!requests.has(id)) {
    const request = (async () => {
      const thread = await readBoardThread(workspace, node)
      const messages = await codex.readThreadMessages(thread, { includeTurnIds: true })
      return board.hydrateThread(id, messages, { refresh })
    })().finally(() => requests.delete(id))
    requests.set(id, request)
  }
  return requests.get(id)
}

async function chooseProjectFolder(res) {
  if (!windows && process.platform !== 'darwin') throw new HttpError(501, 'Введи путь к папке вручную.')
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (windows) res.once('close', cancel)
  try {
    if (windows) return sendJson(res, 200, { path: await chooseWindowsFolder(controller.signal) })
    const { stdout } = await openFinder('/usr/bin/osascript', [
      '-e', 'POSIX path of (choose folder with prompt "Выбери папку для Orbiwise")',
    ])
    sendJson(res, 200, { path: stdout.replace(/\r?\n$/u, '') })
  } catch (error) {
    if (controller.signal.aborted) return
    if (error.stderr?.includes('(-128)')) return sendJson(res, 200, { path: null })
    throw new HttpError(500, 'Не удалось открыть окно выбора папки. Введи путь вручную.')
  } finally {
    if (windows) res.off('close', cancel)
  }
}

function moveToTrash(path) {
  if (windows) return recycleWindowsItem(path)
  if (process.platform !== 'darwin') throw new HttpError(501, 'Перемещение в Корзину доступно на Windows и macOS.')
  const script = `
    ObjC.import('Foundation')
    function run(args) {
      const error = Ref()
      const url = $.NSURL.fileURLWithPath(args[0])
      if (!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, Ref(), error)) {
        throw Error(ObjC.unwrap(error[0].localizedDescription))
      }
    }
  `
  try {
    execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, path], { stdio: 'pipe' })
  } catch {
    throw new HttpError(409, 'macOS не удалось переместить объект в Корзину.')
  }
}

async function trashFolder(workspaceId, nodeId) {
  if (!windows) return workspaces.trash(workspaceId, moveToTrash, nodeId)

  let target
  const move = path => {
    const identity = lstatSync(path, { bigint: true, throwIfNoEntry: false })
    if (!identity?.isDirectory() || (target && (target.path !== path || target.dev !== identity.dev || target.ino !== identity.ino))) {
      throw new HttpError(409, 'Папка изменилась. Обнови канвас и повтори.')
    }
    target ??= { path, dev: identity.dev, ino: identity.ino }
    return moveToTrash(path)
  }

  try {
    return workspaces.trash(workspaceId, move, nodeId)
  } catch (error) {
    if (error.code !== 'RECYCLE_IN_USE' || !target) throw error
    const released = await codex.releaseIdleFolderThreads(target.path).catch(() => false)
    if (released !== true) throw error
  }
  return workspaces.trash(workspaceId, move, nodeId)
}

async function servePresentation(res, board, id, page, query) {
  if (!isPresentation(getNode(board, id))) throw new HttpError(415, 'Выбери презентацию или PDF.')
  const { absolute } = board.getReferencePath(id)
  if (page === undefined) return sendJson(res, 200, await presentations.describe(absolute))
  const version = query.get('v')
  if (!/^[a-f0-9]{32}$/.test(version ?? '') || !/^[1-9]\d{0,6}$/.test(page)) {
    throw new HttpError(400, 'Не удалось определить версию презентации или номер слайда.')
  }
  const bytes = await presentations.slide(absolute, version, Number(page), query.get('preview') === '1')
  res.writeHead(200, {
    'Content-Type': 'image/png', 'Content-Length': bytes.length,
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'private, max-age=300',
  })
  res.end(bytes)
}

function uploadPlacement(query) {
  const placement = { name: query.get('name'), parentId: query.get('parentId') }
  for (const field of ['x', 'y', 'width', 'height']) {
    if (query.has(field)) placement[field] = Number(query.get(field))
  }
  return placement
}

async function importPresentation(req, res, workspace, query) {
  const bytes = await readBody(req, maxPresentationBytes, 'application/octet-stream')
  const input = parsePresentationImport(uploadPlacement(query), bytes)
  // Reopen after receiving the body in case the workspace moved during upload.
  const current = workspaces.open(workspace.id, { createLegacy: false })
  sendJson(res, 201, current.board.create(input))
}

async function sheetApi(req, res, { path, searchParams, workspace }) {
  const board = () => workspaces.open(workspace.id, { createLegacy: false }).board
  if (req.method === 'POST' && path === '/api/spreadsheets') {
    const upload = req.headers['content-type']?.split(';')[0] === 'application/octet-stream'
    const bytes = upload ? await readBody(req, maxSpreadsheetBytes, 'application/octet-stream') : null
    const input = upload ? uploadPlacement(searchParams) : await readJson(req)
    return sendJson(res, 201, await createSpreadsheet(board, input, bytes))
  }
  const id = path.match(/^\/api\/spreadsheets\/([\w-]+)$/u)?.[1]
  if (id && req.method === 'GET') {
    return sendJson(res, 200, await loadSpreadsheet(board(), id, searchParams.get('preview') === '1'))
  }
  if (id && req.method === 'PUT') {
    return sendJson(res, 200, await saveSpreadsheet(board, id, await readJson(req, maxSpreadsheetSaveBytes)))
  }
  throw new HttpError(404, 'Запрос к таблице не найден.')
}

async function findApi(req, res, { path, searchParams, apiBase, workspace }) {
  if (path === '/api/spreadsheets' || path.startsWith('/api/spreadsheets/')) {
    return sheetApi(req, res, { path, searchParams, workspace })
  }
  const { method } = req
  const { board, root: boardRoot, running } = workspace
  const nodeMatch = path.match(/^\/api\/nodes\/([\w-]+)$/)
  const chatMatch = path.match(/^\/api\/chat\/([\w-]+)$/)
  const linkMatch = path.match(/^\/api\/workspace-links\/([\w-]+)$/)
  const [, deckId, page] = path.match(/^\/api\/presentations\/([\w-]+)(?:\/(\d+))?$/) ?? []
  const [, markdownId] = path.match(/^\/api\/markdown\/([\w-]+)$/) ?? []
  const [, itemId, itemAction] = path.match(/^\/api\/nodes\/([\w-]+)\/(markdown|image|file|link|link-preview|link-image)$/) ?? []
  const [, chatId, chatAction] = path.match(/^\/api\/chat\/([\w-]+)\/(send|steer|stop|approval|questions|convert|export|fork|open-codex|artifact|activity|history|image|generated-images|generated-image|visualization)$/) ?? []

  if (method === 'GET' && path === '/api/board') {
    const current = board.syncFolder({ excludedRoots: workspaces.privateRoots(boardRoot) })
    if (hasDrawing(boardRoot)) current.hasDrawing = true
    sendJson(res, 200, current)
  } else if (method === 'GET' && path === '/api/drawing') {
    sendJson(res, 200, { strokes: readDrawing(boardRoot) })
  } else if (method === 'PATCH' && path === '/api/drawing') {
    const input = await readJson(req, 16 * 1024 * 1024)
    sendJson(res, 200, patchDrawing(workspaces.open(workspace.id, { createLegacy: false }).root, input))
  } else if (method === 'GET' && path === '/api/canvas') {
    sendJson(res, 200, board.exportCanvas(`http://127.0.0.1:${req.socket.localPort}`), {
      'Content-Disposition': 'attachment; filename="orbiwise.canvas"',
    })
  } else if (method === 'GET' && path === '/api/markdown/links') {
    sendJson(res, 200, await collectMarkdownLinks(board, workspaces.privateRoots(boardRoot)))
  } else if (path === '/api/project/writer-locks' && method === 'GET') {
    // Only check threads already linked to this workspace. The probe never starts the CLI.
    const locked = windows ? await lockedChatIds(board.chatThreads(), codexHome, codex.ownsWriter) : null
    sendJson(res, 200, { locked })
  } else if (path === '/api/project/chats' && method === 'GET') {
    const excluded = workspaces.privateRoots(boardRoot)
    const chats = new Map()
    // One listing can contain many threads in the same working directory.
    // Recheck the path on every refresh and before reading any history.
    const directories = new Map()
    for await (const thread of codex.listThreads()) {
      const chat = await projectChat(boardRoot, thread, excluded, directories)
      if (chat && !chats.has(chat.id)) chats.set(chat.id, chat)
    }
    // A deleted local chat still exists in Codex. Keep it out of the folder
    // tree as well as the board, including when a listing was already in flight.
    const catalog = [...chats.values()].filter(chat => !board.isThreadRemoved(chat.id))
    const synced = workspaces.open(workspace.id).board.syncFolder({
      threads: catalog, excludedRoots: excluded,
    })
    // Return the imported cards so initial load and refresh can append missing
    // cards without overwriting user edits made while history was loading.
    sendJson(res, 200, { chats: catalog, nodes: synced.nodes.filter(node => node.imported || node.kind === 'frame') })
  } else if (path === '/api/project/chats' && method === 'POST') {
    const { id } = await readJson(req)
    if (typeof id !== 'string' || !/^[\w-]{1,128}$/u.test(id)) throw new HttpError(400, 'Неверный идентификатор чата.')
    if (board.isThreadRemoved(id)) throw new HttpError(404, 'Чат удалён из этой папки.')
    const existing = board.get({ includeMessages: false }).nodes.find(node => node.kind === 'chat' && node.threadId === id)
    if (existing) return sendJson(res, 200, await hydrateProjectChat(workspace, existing.id))
    const thread = await codex.readThread(id)
    const excludedRoots = workspaces.privateRoots(boardRoot)
    const chat = await projectChat(boardRoot, thread, excludedRoots)
    if (!chat) throw new HttpError(404, 'Этот чат не относится к выбранной папке.')
    const messages = await codex.readThreadMessages(thread, { includeTurnIds: true })
    const { nodes } = workspaces.open(workspace.id).board.syncFolder({ threads: [chat], excludedRoots })
    const imported = nodes.find(node => node.kind === 'chat' && node.threadId === id)
    if (!imported) throw new HttpError(404, 'Папка чата не найдена.')
    sendJson(res, 200, board.hydrateThread(imported.id, messages))
  } else if (method === 'GET' && markdownId) {
    sendJson(res, 200, board.getMarkdown(markdownId))
  } else if (method === 'PUT' && markdownId) {
    const { markdown, version } = await readJson(req, maxMarkdownBodySize)
    sendJson(res, 200, board.saveMarkdown(markdownId, { markdown, version }))
  } else if (method === 'POST' && path === '/api/workspace-links') {
    const node = workspaces.addWorkspaceLink(workspace.id, await readJson(req))
    sendJson(res, 201, { node, workspaces: workspaces.list() })
  } else if (method === 'DELETE' && linkMatch) {
    await readJson(req)
    sendJson(res, 200, board.removeWorkspaceLink(linkMatch[1]))
  } else if (method === 'GET' && deckId) {
    await servePresentation(res, board, deckId, page, searchParams)
  } else if (method === 'POST' && path === '/api/presentations') {
    await importPresentation(req, res, workspace, searchParams)
  } else if (method === 'POST' && path === '/api/nodes/import') {
    const input = await readJson(req, maxBodySize + canvasImportAllowance)
    sendJson(res, 201, board.create(parseCanvasImport(input)))
  } else if (method === 'POST' && path === '/api/nodes') {
    const input = await readJson(req)
    if (['image', 'markdown', 'file'].includes(input.kind)) {
      throw new HttpError(400, 'Добавь файл через импорт.')
    }
    if (input.kind === 'workspace') throw new HttpError(400, 'Используй создание ссылки на доску.')
    sendJson(res, 201, board.create(input))
  } else if (method === 'GET' && itemAction === 'markdown') {
    const node = getNode(board, itemId)
    if (node.kind !== 'markdown' && node.kind !== 'sticky') {
      throw new HttpError(400, 'Эта карточка не является Markdown-файлом.')
    }
    const file = board.getCanvasFile(itemId)
    sendJson(res, 200, { path: file.path, markdown: readCanvasMarkdown(file.absolute) })
  } else if (method === 'GET' && (itemAction === 'link-preview' || itemAction === 'link-image')) {
    const node = getNode(board, itemId)
    if (node.kind !== 'link') throw new HttpError(404, 'Веб-ссылка не найдена.')
    const preview = await linkPreview(node.url).catch(() => null)
    if (itemAction === 'link-preview') {
      sendJson(res, 200, { title: preview?.title || node.title, description: preview?.description || '', hasImage: Boolean(preview?.image) })
    } else {
      if (!preview?.image) throw new HttpError(404, 'У страницы нет обложки.')
      const image = await linkPreviewImage(preview.image).catch(() => null)
      if (!image) throw new HttpError(404, 'Обложка страницы недоступна.')
      sendImage(res, image)
    }
  } else if (method === 'GET' && itemAction === 'image') {
    const reference = searchParams.get('path')
    if (itemId.startsWith(vaultMarkdownPrefix) && reference !== null) {
      const file = board.getMarkdownFile(itemId)
      sendImage(res, await readLocalImage(reference, dirname(file.absolutePath), boardRoot))
      return
    }
    const node = getNode(board, itemId)
    const supported = reference === null ? node.kind === 'image' : ['markdown', 'sticky'].includes(node.kind)
    if (!supported) {
      throw new HttpError(400, 'Изображение для этой карточки недоступно.')
    }
    const file = board.getCanvasFile(itemId)
    sendImage(res, await readLocalImage(reference ?? file.absolute, dirname(file.absolute), boardRoot))
  } else if (method === 'PATCH' && path === '/api/nodes/color') {
    const { ids, color } = await readJson(req)
    sendJson(res, 200, board.setNodeColors(ids, color))
  } else if (method === 'PATCH' && path === '/api/nodes/visibility') {
    const { ids, hidden } = await readJson(req)
    if (hidden === true && Array.isArray(ids)) {
      for (const id of ids) requireIdleChat(running, id)
    }
    sendJson(res, 200, board.setNodeVisibility(ids, hidden))
  } else if (method === 'PATCH' && nodeMatch) {
    const patch = await readJson(req)
    sendJson(res, 200, await updateNode(workspace, nodeMatch[1], patch))
  } else if (method === 'DELETE' && chatMatch) {
    const expected = await readJson(req)
    const id = chatMatch[1]
    requireIdleChat(running, id)
    if (hydratingChats.get(board)?.has(id)) throw new HttpError(409, 'Дождись загрузки истории чата.')
    workspaces.trashChat(workspace.id, moveToTrash, id, expected)
    if (expected.threadId) generatedCache.delete(workspace.id, expected.threadId)
    sendJson(res, 200, { board: board.get() })
  } else if (method === 'DELETE' && itemAction === 'file') {
    const { path: expectedPath } = await readJson(req)
    workspaces.trashFile(workspace.id, moveToTrash, itemId, expectedPath)
    sendJson(res, 200, { board: board.get() })
  } else if (method === 'DELETE' && itemAction === 'link') {
    const { url } = await readJson(req)
    sendJson(res, 200, { board: board.removeLink(itemId, url) })
  } else if (method === 'DELETE' && nodeMatch) {
    await readJson(req)
    await trashFolder(workspace.id, nodeMatch[1])
    sendJson(res, 200, { board: board.get(), workspaces: workspaces.list() })
  } else if (method === 'PUT' && path === '/api/edges') {
    const { edges, compact } = await readJson(req)
    sendJson(res, 200, board.setEdges(edges, { compact: compact === true }))
  } else if (method === 'POST' && chatAction === 'send') {
    await sendChat(req, res, chatId, workspace)
  } else if (method === 'POST' && chatAction === 'steer') {
    await steerChat(req, res, chatId, workspace)
  } else if (method === 'POST' && chatAction === 'open-codex') {
    const body = await readJson(req)
    if (Object.keys(body).length || searchParams.size) throw new HttpError(400, 'Запрос не принимает параметры.')
    sendJson(res, 200, await openCodexThread(getChat(board, chatId), running))
  } else if (method === 'POST' && chatAction === 'fork') {
    await forkChat(req, res, chatId, workspace)
  } else if (method === 'POST' && chatAction === 'history') {
    await readJson(req)
    sendJson(res, 200, await hydrateProjectChat(workspace, chatId))
  } else if (method === 'POST' && chatAction === 'stop') {
    await readJson(req)
    const { threadId } = getChat(board, chatId)
    if (!threadId || !await codex.interrupt(threadId)) {
      throw new HttpError(409, 'У Codex пока нет запущенного ответа, который можно остановить.')
    }
    sendJson(res, 200, { stopped: true })
  } else if (method === 'POST' && chatAction === 'approval') {
    const { id, decision } = await readJson(req)
    if (typeof id !== 'string' || !id.trim() || id.length > 128 || !['accept', 'decline'].includes(decision)) {
      throw new HttpError(400, 'Некорректный ответ на запрос подтверждения.')
    }
    const { threadId } = getChat(board, chatId)
    if (!running.has(chatId) || !threadId || !await codex.respondApproval(threadId, id, decision)) {
      throw new HttpError(409, 'Этот запрос подтверждения больше не доступен.')
    }
    sendJson(res, 200, { resolved: true })
  } else if (method === 'POST' && chatAction === 'questions') {
    const { id, answers } = await readJson(req)
    if (typeof id !== 'string' || !id.trim() || id.length > 128) {
      throw new HttpError(400, 'Некорректный запрос вопроса Codex.')
    }
    const checkedAnswers = validateQuestionAnswers(answers)
    const { threadId } = getChat(board, chatId)
    if (!running.has(chatId) || !threadId || !await codex.respondQuestions(threadId, id, checkedAnswers)) {
      throw new HttpError(409, 'Этот вопрос Codex больше не доступен.')
    }
    sendJson(res, 200, { resolved: true })
  } else if (method === 'POST' && chatAction === 'convert') {
    await convertChat(req, res, chatId, workspace)
  } else if (method === 'POST' && chatAction === 'export') {
    await exportChat(req, res, chatId, workspace)
  } else if (method === 'GET' && chatAction === 'artifact') {
    sendJson(res, 200, board.getArtifact(chatId))
  } else if (method === 'GET' && chatAction === 'activity') {
    const { threadId } = getChat(board, chatId)
    const activity = threadId && codex.latestActivity ? await codex.latestActivity(threadId) : []
    sendJson(res, 200, { activity })
  } else if (method === 'GET' && chatAction === 'image') {
    const reference = searchParams.get('path')
    const frameFolder = board.getChatFolder(chatId)
    const raster = await readLocalImage(reference, frameFolder, boardRoot).catch(error => {
      if (error.status !== 404) throw error
      const transcriptFolder = board.getChatTranscriptFolder(chatId)
      if (frameFolder === transcriptFolder) throw error
      return readLocalImage(reference, transcriptFolder, boardRoot)
    })
    sendImage(res, raster)
  } else if (method === 'GET' && chatAction === 'visualization') {
    sendChatVisualization(res, workspace, chatId, searchParams.get('path'), workspaces.privateRoots(boardRoot))
  } else if (method === 'GET' && chatAction === 'generated-images') {
    const images = await generatedCache.get(workspace.id, getChat(board, chatId).threadId)
    sendJson(res, 200, {
      images: images.map(({ id }, index) => ({
        id,
        name: images.length === 1 ? 'Изображение Codex' : `Изображение Codex ${index + 1}`,
        url: `${apiBase}/chat/${chatId}/generated-image?image=${encodeURIComponent(id)}`,
      })),
    })
  } else if (method === 'GET' && chatAction === 'generated-image') {
    await sendGeneratedImage(res, workspace.id, getChat(board, chatId).threadId, searchParams.get('image'))
  } else if (method === 'POST' && path === '/api/reveal') {
    await reveal(req, res, workspace)
  } else {
    throw new HttpError(404, 'Запрос не найден.')
  }
}

// Only direct, unscoped operations that can start on an empty folder may
// initialize the old default board. Unknown URLs and missing IDs must not.
const legacyEntryPoints = new Set([
  'GET /api/board', 'GET /api/canvas', 'GET /api/markdown/links', 'GET /api/project/chats',
  'POST /api/project/chats', 'POST /api/nodes', 'POST /api/nodes/import', 'POST /api/presentations', 'POST /api/workspace-links',
  'PUT /api/edges', 'POST /api/reveal', 'POST /api/spreadsheets',
])

async function routeApi(req, res, { pathname, searchParams }) {
  if (req.method === 'POST' && pathname === '/api/workspaces/choose-folder') {
    await readJson(req)
    return chooseProjectFolder(res)
  }
  if (pathname === '/api/workspaces') {
    if (req.method === 'GET') return sendJson(res, 200, { workspaces: workspaces.list() })
    if (req.method === 'POST') {
      const { title, path, template } = await readJson(req)
      if (path !== undefined && template !== undefined) throw new HttpError(400, 'Для шаблона нужна новая папка.')
      return sendJson(res, 201, { workspace: path === undefined ? workspaces.create(title, template) : workspaces.attach(path) })
    }
    throw new HttpError(405, 'Метод не поддерживается.')
  }
  const workspaceDelete = pathname.match(/^\/api\/workspaces\/([\w-]+)$/)
  if (req.method === 'DELETE' && workspaceDelete) {
    await readJson(req)
    await trashFolder(workspaceDelete[1])
    return sendJson(res, 200, { workspaces: workspaces.list() })
  }
  const scope = pathname.match(/^\/api\/workspaces\/([\w-]+)(\/.*)$/)
  if (!scope && pathname.startsWith('/api/workspaces/')) throw new HttpError(404, 'Запрос не найден.')
  const path = scope ? '/api' + scope[2] : pathname
  if (scope && path === '/api/folders') {
    if (req.method !== 'GET') throw new HttpError(405, 'Метод не поддерживается.')
    const folders = workspaces.folders(scope[1], searchParams.get('path') ?? '')
    return sendJson(res, 200, { folders })
  }
  if (req.method === 'GET' && path === '/api/health') {
    const root = scope ? workspaces.rootFor(scope[1]) : workspaces.legacyRoot
    return sendJson(res, 200, { app: 'orbiwise', root })
  }
  const nodeMatch = path.match(/^\/api\/nodes\/([\w-]+)$/)
  if (req.method === 'GET' && nodeMatch) {
    return sendJson(res, 200, workspaces.readNode(scope?.[1] ?? 'default', nodeMatch[1]))
  }
  const scoped = scope && workspaces.open(scope[1], { createLegacy: false })
  if (req.method === 'GET' && path === '/api/models') {
    return sendJson(res, 200, { models: await codex.listModels() })
  }
  const workspace = scoped ?? workspaces.open('default', { createLegacy: legacyEntryPoints.has(`${req.method} ${path}`) })
  const apiBase = scope ? `/api/workspaces/${workspace.id}` : '/api'
  const handle = () => findApi(req, res, { path, searchParams, apiBase, workspace })
  if (path === '/api/project/chats') return withThreadCatalog(workspace.board, handle)
  await handle()
}

const server = createServer(async (req, res) => {
  try {
    const url = requestUrl(req)
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      await routeApi(req, res, url)
    } else {
      await serveBuild(req, res, url.pathname, buildRoot)
    }
  } catch (error) {
    if (res.destroyed) {
      return
    }
    if (res.headersSent) {
      res.end()
      return
    }
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500
    if (status >= 500) {
      console.error(error)
    }
    sendJson(res, status, { message: error.message || 'Запрос завершился ошибкой.' })
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`Orbiwise: http://127.0.0.1:${server.address().port}`)
})

function shutdown() {
  codex.close()
  presentations.close()
  server.close()
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
