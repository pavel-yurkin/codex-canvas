import { execFile } from 'node:child_process'
import { readFile, realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { canvasImportAllowance, maxMarkdownBytes, parseCanvasImport, readCanvasMarkdown, vaultMarkdownPrefix } from './canvas-items.js'
import { createCodexBridge, summaryFormatVersion } from './codex.js'
import { collectMarkdownLinks } from './markdown-links.js'
import { createWorkspaceRegistry } from './workspaces.js'
import {
  decodeGeneratedRaster, imageRequestAllowance, maxGeneratedResultLength,
  parseImageUploads, readLocalImage, removeImageUploads, saveImageUploads,
} from './images.js'

const port = Number(process.env.PORT ?? 4321)
const vaultRoot = resolve(process.env.CANVAS_VAULT_DIR ?? fileURLToPath(new URL('../canvas-workspace', import.meta.url)))
const buildRoot = fileURLToPath(new URL('../dist', import.meta.url))
const workspaces = createWorkspaceRegistry(vaultRoot, resolve(process.env.CANVAS_WORKSPACES_DIR ?? `${vaultRoot}-boards`))
const codex = createCodexBridge()
const codexHome = resolve(process.env.CODEX_HOME ?? resolve(homedir(), '.codex'))
const generatedCache = new Map()
const generatedCacheTTL = 20_000
const generatedCacheLimit = 3
const openFinder = promisify(execFile)
const maxBodySize = 512 * 1024
const maxMarkdownBodySize = maxBodySize + 6 * maxMarkdownBytes
const editableFields = ['title', 'parentId', 'x', 'y', 'width', 'height', 'archived', 'text', 'color']
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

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

async function readJson(req, maxSize = maxBodySize) {
  const contentType = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
  if (contentType !== 'application/json') {
    throw new HttpError(415, 'Запрос должен содержать JSON.')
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
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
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
      && (origin.port === host.port || origin.port === '5173')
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

function updateNode({ board, running }, id, input) {
  const patch = Object.fromEntries(editableFields.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]))
  const node = getNode(board, id)
  const changesFolder = ['parentId', 'title'].some(key => Object.hasOwn(patch, key) && patch[key] !== node[key])
  if (changesFolder && running.size > 0) {
    throw new HttpError(409, 'Дождись ответа Codex, прежде чем менять папки.')
  }
  return board.update(id, patch)
}

async function sendChat(req, res, id, { board, running, id: workspaceId }) {
  const { text = '', images = [], model, effort, approvalPolicy = 'never', mode = 'default' } = await readJson(
    req, maxBodySize + imageRequestAllowance,
  )
  if (typeof text !== 'string') {
    throw new HttpError(400, 'Сообщение должно содержать текст.')
  }
  if (Buffer.byteLength(text) > maxBodySize) throw new HttpError(413, 'Сообщение слишком большое.')
  if (model !== undefined && (typeof model !== 'string' || !/^[\w][\w./:-]{0,119}$/.test(model))) {
    throw new HttpError(400, 'Некорректная модель Codex.')
  }
  if (effort !== undefined && (typeof effort !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(effort))) {
    throw new HttpError(400, 'Некорректный уровень рассуждений Codex.')
  }
  if (!['never', 'on-request'].includes(approvalPolicy)) {
    throw new HttpError(400, 'Некорректный режим подтверждений Codex.')
  }
  if (!['default', 'plan'].includes(mode)) {
    throw new HttpError(400, 'Некорректный режим работы Codex.')
  }
  const uploads = parseImageUploads(images)
  if (!text.trim() && !uploads.length) {
    throw new HttpError(400, 'Напиши сообщение для Codex или прикрепи изображение.')
  }
  const chat = getChat(board, id)
  requireIdleChat(running, id)
  const publish = event => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(`${JSON.stringify(event)}\n`)
    }
  }

  let attachments = []
  let saved = false
  let threadId = chat.threadId
  running.add(id)
  try {
    const folder = board.getChatFolder(id)
    if (uploads.length) {
      attachments = await saveImageUploads(uploads, board.getChatImageFolder(id), board.getChatTranscriptFolder(id))
    }
    const message = { role: 'user', text }
    if (attachments.length) message.images = attachments.map(({ image }) => image)
    const node = board.appendMessage(id, message)
    saved = true
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    })
    publish({ type: 'node', node })
    const { text: answer } = await codex.run({
      threadId,
      folder,
      title: chat.title,
      prompt: text,
      model,
      effort,
      approvalPolicy,
      mode,
      images: attachments.map(({ file }) => file),
      onThread: value => {
        threadId = value
        publish({ type: 'node', node: board.update(id, { threadId }) })
      },
      onText: text => publish({ type: 'delta', text }),
      onStatus: text => publish({ type: 'status', text }),
      onActivity: activity => publish({ type: 'activity', activity }),
      onApproval: approval => publish({ type: 'approval', approval }),
      onQuestion: question => publish({ type: 'question', question }),
    })
    const updated = answer?.trim()
      ? board.appendMessage(id, { role: 'assistant', text: answer })
      : getNode(board, id)
    publish({ type: 'done', node: updated })
  } catch (error) {
    if (!res.headersSent) {
      throw error
    }
    if (error.code === 'CODEX_INTERRUPTED') {
      publish({ type: 'done', node: getNode(board, id), interrupted: true })
    } else {
      publish({ type: 'error', message: error.message || 'Не удалось получить ответ Codex.' })
    }
  } finally {
    if (!saved) await removeImageUploads(attachments)
    if (threadId) generatedCache.delete(`${workspaceId}:${threadId}`)
    running.delete(id)
    if (res.headersSent && !res.destroyed) {
      res.end()
    }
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

async function generatedItems(workspaceId, threadId) {
  if (!threadId) return []
  const key = `${workspaceId}:${threadId}`
  const previous = generatedCache.get(key)
  if (previous?.expires > Date.now()) return previous.items
  const items = codex.listGeneratedImages(threadId).then(results => {
    let remaining = maxGeneratedResultLength
    return results.flatMap(({ id, savedPath, result }) => {
      const source = typeof savedPath === 'string' ? savedPath : null
      const material = typeof result === 'string' && result.length <= remaining ? result : null
      remaining -= material?.length ?? 0
      return source || material ? [{ id, savedPath: source, result: material }] : []
    })
  })
  generatedCache.delete(key)
  generatedCache.set(key, { expires: Date.now() + generatedCacheTTL, items })
  if (generatedCache.size > generatedCacheLimit) {
    generatedCache.delete(generatedCache.keys().next().value)
  }
  try {
    return await items
  } catch (error) {
    if (generatedCache.get(key)?.items === items) generatedCache.delete(key)
    throw error
  }
}

async function sendGeneratedImage(res, workspaceId, threadId, id) {
  const image = (await generatedItems(workspaceId, threadId)).find(item => item.id === id)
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

async function convertChat(req, res, id, { board, running }) {
  await readJson(req)
  const chat = getChat(board, id)
  requireIdleChat(running, id)
  if (chat.messages.length === 0) {
    throw new HttpError(400, 'Отправь хотя бы одно сообщение, чтобы создать Markdown-заметку.')
  }

  running.add(id)
  try {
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

async function reveal(req, res, { board, root: boardRoot }) {
  const { id, artifact } = await readJson(req)
  if (process.platform !== 'darwin') {
    throw new HttpError(501, 'Открытие папки доступно только на macOS.')
  }
  const node = id ? getNode(board, id) : null
  const nodePath = node?.archived && artifact !== false ? node.artifactPath ?? node.path : node?.path
  const candidate = nodePath ? resolve(boardRoot, nodePath) : node ? null : boardRoot
  const path = candidate && await finderPath(boardRoot, candidate)
  if (path) {
    await openFinder('/usr/bin/open', node && node.kind !== 'frame' ? ['-R', path] : [path])
    return sendJson(res, 200, { path })
  }
  if (node?.kind === 'chat') {
    const folder = candidate && await finderPath(boardRoot, dirname(candidate))
    if (folder) {
      await openFinder('/usr/bin/open', [folder])
      return sendJson(res, 200, { path: folder })
    }
    if (node.threadId) {
      await openFinder('/usr/bin/open', ['codex://threads/' + encodeURIComponent(node.threadId)])
      return sendJson(res, 200, { opened: 'codex' })
    }
  }
  throw new HttpError(404, 'Папка элемента не найдена.')
}

async function findApi(req, res, { path, searchParams, apiBase, workspace }) {
  const { method } = req
  const { board, root: boardRoot, running } = workspace
  const nodeMatch = path.match(/^\/api\/nodes\/([\w-]+)$/)
  const [, markdownId] = path.match(/^\/api\/markdown\/([\w-]+)$/) ?? []
  const [, itemId, itemAction] = path.match(/^\/api\/nodes\/([\w-]+)\/(markdown|image)$/) ?? []
  const [, chatId, chatAction] = path.match(/^\/api\/chat\/([\w-]+)\/(send|stop|approval|questions|convert|artifact|activity|image|generated-images|generated-image)$/) ?? []

  if (method === 'GET' && path === '/api/health') {
    sendJson(res, 200, { app: 'codex-canvas', root: boardRoot })
  } else if (method === 'GET' && path === '/api/board') {
    sendJson(res, 200, board.get())
  } else if (method === 'GET' && path === '/api/models') {
    sendJson(res, 200, { models: await codex.listModels() })
  } else if (method === 'GET' && path === '/api/canvas') {
    sendJson(res, 200, board.exportCanvas(), {
      'Content-Disposition': 'attachment; filename="codex-canvas.canvas"',
    })
  } else if (method === 'GET' && path === '/api/markdown/links') {
    sendJson(res, 200, await collectMarkdownLinks(board))
  } else if (method === 'GET' && markdownId) {
    sendJson(res, 200, board.getMarkdown(markdownId))
  } else if (method === 'PUT' && markdownId) {
    const { markdown, version } = await readJson(req, maxMarkdownBodySize)
    sendJson(res, 200, board.saveMarkdown(markdownId, { markdown, version }))
  } else if (method === 'POST' && path === '/api/nodes/import') {
    const input = await readJson(req, maxBodySize + canvasImportAllowance)
    sendJson(res, 201, board.create(parseCanvasImport(input)))
  } else if (method === 'POST' && path === '/api/nodes') {
    const input = await readJson(req)
    if (input.kind === 'image' || input.kind === 'markdown') {
      throw new HttpError(400, 'Добавь файл через импорт.')
    }
    sendJson(res, 201, board.create(input))
  } else if (method === 'GET' && itemAction === 'markdown') {
    const node = getNode(board, itemId)
    if (node.kind !== 'markdown' && node.kind !== 'sticky') {
      throw new HttpError(400, 'Эта карточка не является Markdown-файлом.')
    }
    const file = board.getCanvasFile(itemId)
    sendJson(res, 200, { path: file.path, markdown: readCanvasMarkdown(file.absolute) })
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
  } else if (method === 'PATCH' && nodeMatch) {
    const patch = await readJson(req)
    sendJson(res, 200, updateNode(workspace, nodeMatch[1], patch))
  } else if (method === 'PUT' && path === '/api/edges') {
    const { edges } = await readJson(req)
    sendJson(res, 200, board.setEdges(edges))
  } else if (method === 'POST' && chatAction === 'send') {
    await sendChat(req, res, chatId, workspace)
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
  } else if (method === 'GET' && chatAction === 'generated-images') {
    const images = await generatedItems(workspace.id, getChat(board, chatId).threadId)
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

async function routeApi(req, res, { pathname, searchParams }) {
  if (pathname === '/api/workspaces') {
    if (req.method === 'GET') return sendJson(res, 200, { workspaces: workspaces.list() })
    if (req.method === 'POST') {
      const { title } = await readJson(req)
      return sendJson(res, 201, { workspace: workspaces.create(title) })
    }
    throw new HttpError(405, 'Метод не поддерживается.')
  }
  const scope = pathname.match(/^\/api\/workspaces\/([\w-]+)(\/.*)$/)
  if (!scope && pathname.startsWith('/api/workspaces/')) throw new HttpError(404, 'Запрос не найден.')
  const workspace = workspaces.open(scope?.[1] ?? 'default')
  const apiBase = scope ? `/api/workspaces/${workspace.id}` : '/api'
  const path = scope ? '/api' + scope[2] : pathname
  await findApi(req, res, { path, searchParams, apiBase, workspace })
}

async function serveBuild(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    throw new HttpError(405, 'Метод не поддерживается.')
  }
  const path = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).slice(1)
  const file = resolve(buildRoot, path)
  const fileRelative = relative(buildRoot, file)
  if (!fileRelative || isAbsolute(fileRelative) || fileRelative === '..' || fileRelative.startsWith(`..${sep}`)) {
    throw new HttpError(404, 'Файл не найден.')
  }
  let data
  try {
    data = await readFile(file)
  } catch (error) {
    if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) {
      if (pathname === '/') {
        throw new HttpError(404, 'Сначала собери интерфейс командой npm run build.')
      }
      throw new HttpError(404, 'Файл не найден.')
    }
    throw error
  }
  res.writeHead(200, {
    'Content-Type': mimeTypes[extname(file)] ?? 'application/octet-stream',
    'Content-Length': data.length,
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(req.method === 'HEAD' ? undefined : data)
}

const server = createServer(async (req, res) => {
  try {
    const url = requestUrl(req)
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      await routeApi(req, res, url)
    } else {
      await serveBuild(req, res, url.pathname)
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
  console.log(`Codex Canvas: http://127.0.0.1:${server.address().port}`)
})

function shutdown() {
  codex.close()
  server.close()
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
