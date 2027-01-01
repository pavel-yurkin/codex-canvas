// Serve the build via Playwright. No request reaches a live server or the system Trash.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { createWorkspaceRegistry } from '../server/workspaces.js'
import { seedLegacyChat } from '../tests/fs-fixtures.js'
import { fitCanvas } from './browser-viewport.mjs'

const dist = resolve(process.argv[2] ?? 'dist')
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'orbiwise-remove-')))
try {
  const registry = createWorkspaceRegistry(join(tmp, 'legacy'), join(tmp, 'boards'))
  const root = join(tmp, 'Проверка')
  const legacyMessages = [{ role: 'user', text: 'Поясни ЦПТ на примере.' }]
  const chat = seedLegacyChat(root, { title: 'цпт', x: 390, y: 300, width: 340, height: 245,
    threadId: 'thread-cpt', path: 'цпт.md', messages: legacyMessages })
  const transcript = readFileSync(join(root, chat.path), 'utf8')
  const { id } = registry.attach(root)
  const { board, running } = registry.open(id)
  const note = (title, x, y) => board.create({ kind: 'markdown', title, x, y, width: 300, height: 190, text: title })
  const one = note('Черновик', 0, 0)
  const two = note('Отчёт', 390, 0)
  const three = note('Список', 0, 300)
  const threads = [{ id: chat.threadId, title: chat.title, folder: '' }]
  const files = [one, two, three]
  const removed = []
  const removedChats = []
  const errors = []
  const scope = '/api/workspaces/' + id
  const sendPath = '/chat/' + chat.id + '/send'
  const reply = 'Ответ завершился во время удаления.'
  const { promise: chatCanFinish, resolve: finishChat } = Promise.withResolvers()
  const { promise: deleteCanRespond, resolve: respondToDelete } = Promise.withResolvers()
  const page = await browser.newPage({ viewport: { width: 1420, height: 920 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(4500)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const method = request.method()
    const api = pathname.startsWith(scope + '/') ? pathname.slice(scope.length) : ''
    const send = (json, status = 200) => route.fulfill({ json, status })
    if (method === 'DELETE') {
      const chatId = api.match(/^\/chat\/([\w-]+)$/)?.[1]
      if (chatId) {
        const node = board.getNode(chatId)
        const expected = request.postDataJSON()
        assert.deepEqual(expected, { path: node.path ?? null, artifactPath: node.artifactPath ?? null, threadId: node.threadId ?? null })
        removedChats.push(chatId)
        registry.trashChat(id, source => {
          assert.ok(node.path, 'Deleting a chat without a transcript must not move any files')
          assert.equal(source, join(root, node.path))
          renameSync(source, join(tmp, chatId))
        }, chatId, expected)
        return send({ board: board.get() })
      }
      const file = files.find(item => api === '/nodes/' + item.id + '/file')
      if (!file) {
        errors.push('Unexpected DELETE ' + pathname)
        return route.abort()
      }
      const { path } = request.postDataJSON()
      removed.push(path)
      try {
        registry.trashFile(id, source => {
          assert.equal(source, join(root, file.path))
          if (file === three && removed.length === 3) throw Error('Корзина недоступна')
          renameSync(source, join(tmp, file.id))
        }, file.id, path)
        const snapshot = board.get()
        if (file === one) {
          finishChat()
          await deleteCanRespond
        }
        return send({ board: snapshot })
      } catch (error) {
        return send({ message: error.message }, 409)
      }
    }
    if (api === '/nodes/visibility' && method === 'PATCH') {
      const { ids, hidden } = request.postDataJSON()
      return send(board.setNodeVisibility(ids, hidden))
    }
    if (method === 'POST' && api === sendPath) {
      running.set(chat.id, { sources: [] })
      const submitted = board.appendMessage(chat.id, { role: 'user', text: request.postDataJSON().text })
      await chatCanFinish
      const completed = board.appendMessage(chat.id, { role: 'assistant', text: reply })
      running.delete(chat.id)
      const events = [{ type: 'node', node: submitted }, { type: 'done', node: completed }]
      return route.fulfill({ contentType: 'application/x-ndjson', body: events.map(event => JSON.stringify(event) + '\n').join('') })
    }
    if (method === 'POST' && api === '/chat/' + chat.id + '/history') return send(board.hydrateThread(chat.id, legacyMessages))
    if (method === 'GET') {
      if (pathname === '/api/workspaces') return send({ workspaces: registry.list() })
      if (api === '/board') return send(board.syncFolder())
      if (api === '/models') return send({ models: [] })
      if (api === '/project/writer-locks') return send({ locked: [] })
      if (api === '/project/chats') {
        const { nodes } = board.syncFolder({ threads })
        return send({ chats: threads.filter(thread => !board.isThreadRemoved(thread.id)), nodes: nodes.filter(node => node.imported) })
      }
      if (api === '/chat/' + chat.id + '/activity') return send({ activity: [] })
      if (api === '/chat/' + chat.id + '/generated-images') return send({ images: [] })
      if (api === '/markdown/links') return send({ documents: [], folders: [], edges: [] })
      if (api.startsWith('/markdown/')) return send(board.getMarkdown(api.slice('/markdown/'.length)))
      if (api === '/drawing') return send({ strokes: [] })
      const markdown = api.match(/^\/nodes\/([\w-]+)\/markdown$/)
      if (markdown) return send(board.getMarkdown(markdown[1]))
      if (!pathname.startsWith('/api/')) return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
    }
    errors.push(method + ' ' + pathname)
    return route.abort()
  })

  const card = item => page.locator('.board-flow .react-flow__node[data-id="' + item.id + '"]')
  const heading = item => card(item).locator('.media-node-heading')
  const chatHeading = card(chat).locator('.chat-card-heading strong')
  const draft = page.locator('.chat-tab textarea')
  const menu = name => page.getByRole('menuitem', { name, exact: true })
  const tab = name => page.getByRole('tab', { name, exact: true })
  const tree = name => page.locator('.tree-row').getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const trash = dialog.getByRole('button', { name: 'В Корзину', exact: true })
  const hide = dialog.getByRole('button', { name: 'Скрыть с канваса', exact: true })
  const cancel = async (item = one) => {
    const name = item.kind === 'chat' ? 'Удалить чат?' : 'Удалить файл?'
    await page.getByRole('dialog', { name, exact: true }).waitFor()
    assert.ok((await dialog.innerText()).includes(item.path ?? 'Без связанного Markdown-файла'))
    assert.equal(await hide.count(), 0)
    if (item.path) await trash.waitFor()
    else await dialog.getByRole('button', { name: 'Удалить чат', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }
  await page.goto('http://127.0.0.1/?workspace=' + id)
  await card(two).getByRole('button', { name: 'Открыть заметку' }).click()
  await tab(two.title).waitFor()
  await tab('Проверка').click()
  await heading(one).click()
  for (const key of ['Delete', 'Backspace']) {
    await page.keyboard.press(key)
    await cancel()
  }
  await page.locator('.selection-remove').click()
  await cancel()
  assert.deepEqual(removed, [])

  await heading(one).click({ button: 'right' })
  await menu('Скрыть с канваса…').click()
  await hide.waitFor()
  assert.equal(await trash.count(), 0)
  await hide.click()
  await card(one).waitFor({ state: 'detached' })
  assert.equal(readFileSync(join(root, one.path), 'utf8'), one.title)
  assert.equal(board.getNode(one.id).hidden, true)
  await page.getByRole('button', { name: 'Вернуть «Черновик» на канвас' }).click()

  // The DELETE snapshot predates the final message, but arrives after it.
  await chatHeading.click()
  await card(chat).getByRole('button', { name: 'Открыть чат в отдельной вкладке' }).press('Enter')
  await tab(chat.title).waitFor()
  await draft.fill('Продолжай работу.')
  await Promise.all([
    page.waitForRequest(request => new URL(request.url()).pathname === scope + sendPath),
    draft.press('Enter'),
  ])
  await tab('Проверка').click()
  await heading(one).click({ button: 'right' })
  await menu('Удалить файл…').click()
  await trash.click()
  const latestReply = card(chat).getByText(reply, { exact: true })
  await latestReply.waitFor()
  respondToDelete()
  await card(one).waitFor({ state: 'detached' })
  await latestReply.waitFor()
  assert.deepEqual(removed, [one.path])

  await heading(two).click()
  await heading(three).click({ modifiers: ['Shift'] })
  await page.keyboard.press('Delete')
  await page.getByRole('dialog', { name: 'Удалить файлы?', exact: true }).waitFor()
  await trash.click()
  await dialog.getByRole('alert').filter({ hasText: /Уже в Корзине — 1.*Корзина недоступна/ }).waitFor()
  await page.getByRole('dialog', { name: 'Удалить файл?', exact: true }).waitFor()
  assert.deepEqual(await dialog.getByRole('listitem').allTextContents(), [three.path])
  await card(two).waitFor({ state: 'detached' })
  assert.equal(readFileSync(join(root, three.path), 'utf8'), three.title)
  await trash.click()
  await card(three).waitFor({ state: 'detached' })
  await tab(two.title).waitFor({ state: 'detached' })
  assert.deepEqual(removed, [one.path, two.path, three.path, three.path])
  for (const file of files) {
    assert.equal(existsSync(join(root, file.path)), false)
    assert.equal(readFileSync(join(tmp, file.id), 'utf8'), file.title)
  }

  // The keyboard, selection toolbar and menu must all offer actual chat deletion.
  await chatHeading.click()
  for (const key of ['Delete', 'Backspace']) {
    await page.keyboard.press(key)
    await cancel(chat)
  }
  await page.locator('.selection-remove').click()
  await cancel(chat)
  await chatHeading.click({ button: 'right' })
  await menu('Удалить чат…').click()
  await cancel(chat)
  assert.deepEqual(removedChats, [])
  assert.equal(readFileSync(join(root, chat.path), 'utf8'), transcript)

  await card(chat).getByRole('button', { name: 'Открыть чат в отдельной вкладке' }).press('Enter')
  await draft.fill('Ещё не отправлено')
  await tab('Проверка').click()
  await chatHeading.click()
  await page.keyboard.press('Delete')
  await trash.click()
  await dialog.getByRole('alert').filter({ hasText: /неотправленн/i }).waitFor()
  await page.keyboard.press('Escape')
  assert.deepEqual(removedChats, [])
  await tab(chat.title).click()
  assert.equal(await draft.inputValue(), 'Ещё не отправлено')
  await draft.fill('')
  await tab('Проверка').click()
  await chatHeading.click()
  await page.keyboard.press('Delete')
  await trash.click()
  await card(chat).waitFor({ state: 'detached' })
  await tab(chat.title).waitFor({ state: 'detached' })
  assert.equal(existsSync(join(root, chat.path)), false)
  assert.equal(readFileSync(join(tmp, chat.id), 'utf8'), transcript)
  assert.deepEqual(removedChats, [chat.id])
  await page.reload()
  await page.getByText('Папок, заметок и чатов пока нет.').waitFor()
  assert.equal(await tree(chat.title).count(), 0)
  assert.deepEqual(board.get().nodes, [])

  // Explicit hiding is reversible. Already hidden chats can be deleted in the tree.
  const empty = board.create({ kind: 'chat', title: 'Пустой', x: 390, y: 300 })
  assert.equal(empty.path, undefined)
  await page.reload()
  await card(empty).locator('.chat-card-heading strong').click({ button: 'right' })
  await menu('Скрыть с канваса…').click()
  await hide.waitFor()
  assert.equal(await trash.count(), 0)
  await hide.click()
  await card(empty).waitFor({ state: 'detached' })
  assert.equal(board.getNode(empty.id).hidden, true)
  assert.equal(board.getNode(empty.id).path, undefined)
  await page.reload()
  await tree('Вернуть «Пустой» на канвас').waitFor()
  await tree(empty.title).press('Backspace')
  await cancel(empty)
  await tree(empty.title).click({ button: 'right' })
  await menu('Удалить чат…').click()
  await dialog.getByRole('button', { name: 'Удалить чат', exact: true }).click()
  await tree(empty.title).waitFor({ state: 'detached' })
  assert.equal(existsSync(join(tmp, empty.id)), false)

  const four = note('Вложение', 20, 300)
  files.push(four)
  const extra = board.create({ kind: 'chat', title: 'Вместе с заметкой', x: 390, y: 300 })
  assert.equal(extra.path, undefined)
  await page.reload()
  await card(extra).locator('.chat-card-heading strong').click()
  await heading(four).click({ modifiers: ['Shift'] })
  await page.keyboard.press('Delete')
  await page.getByRole('dialog', { name: 'Удалить выбранные карточки?', exact: true }).waitFor()
  await trash.click()
  await card(four).waitFor({ state: 'detached' })
  await card(extra).waitFor({ state: 'detached' })
  assert.deepEqual(removed, [one.path, two.path, three.path, three.path, four.path])
  assert.equal(readFileSync(join(tmp, four.id), 'utf8'), four.title)
  assert.equal(existsSync(join(tmp, extra.id)), false)

  // Removing an unopened Codex thread should never hydrate or re-import it.
  const thread = { id: 'unopened-thread', title: 'Без локальной истории', folder: '' }
  threads.push(thread)
  const deferred = board.syncFolder({ threads }).nodes.find(node => node.threadId === thread.id)
  assert.equal(deferred.deferredHistory, true)
  await page.reload()
  await tree(thread.title).press('Delete')
  await page.getByRole('dialog', { name: 'Удалить чат?', exact: true }).waitFor()
  assert.equal(await trash.count(), 0)
  await dialog.getByRole('button', { name: 'Удалить чат', exact: true }).click()
  await tree(thread.title).waitFor({ state: 'detached' })
  assert.equal(existsSync(join(tmp, deferred.id)), false)
  assert.deepEqual(removedChats, [chat.id, empty.id, extra.id, deferred.id])
  await page.reload()
  await page.getByText('Папок, заметок и чатов пока нет.').waitFor()
  assert.deepEqual(board.syncFolder({ threads }).nodes, [])

  // An enclosing folder cannot be removed while a pathless chat has a draft.
  const project = board.create({ kind: 'frame', title: 'Проект', width: 650, height: 450 })
  const subfolder = board.create({ kind: 'frame', title: 'Черновики', parentId: project.id,
    x: 25, y: 58, width: 540, height: 330 })
  const pending = board.create({ kind: 'chat', title: 'Новый вопрос', parentId: subfolder.id, x: 25, y: 60 })
  assert.equal(pending.path, undefined)
  const folderDeletes = []
  page.on('request', request => {
    if (request.method() === 'DELETE' && new URL(request.url()).pathname === scope + '/nodes/' + project.id) {
      folderDeletes.push(request.url())
    }
  })
  await page.reload()
  await fitCanvas(page)
  await card(pending).getByRole('button', { name: 'Открыть чат в отдельной вкладке' }).press('Enter')
  await draft.fill('Черновик во вложенной папке')
  await tab('Проверка').click()
  await card(project).locator('.frame-heading').click({ button: 'right' })
  await menu('Удалить папку…').click()
  const folderDialog = page.getByRole('dialog', { name: 'Удалить папку «Проект»?', exact: true })
  await folderDialog.getByRole('button', { name: 'В Корзину', exact: true }).click()
  await folderDialog.getByRole('alert').filter({ hasText: /неотправленные сообщения/i }).waitFor()
  assert.deepEqual(folderDeletes, [])
  await folderDialog.getByRole('button', { name: 'Отмена', exact: true }).click()
  await tab(pending.title).click()
  assert.equal(await draft.inputValue(), 'Черновик во вложенной папке')
  assert.deepEqual(errors, [])
  console.log('Canvas file and chat deletion, cancellation, drafts, hiding, partial failure, retry and sync passed in ' + browser.browserType().name())
} finally {
  await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}
