// Serve the build with two disposable boards. All requests are intercepted.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { createBoard } from '../server/board.js'

const dist = resolve(process.argv[2] ?? 'dist')
const base = 'http://127.0.0.1'
const root = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-pinned-item-')))
let browser
try {
  const origin = { id: 'alpha', title: 'Исходная папка', root: join(root, 'alpha') }
  const current = { id: 'beta', title: 'Другая папка', root: join(root, 'beta') }
  const sourceBoard = createBoard(origin.root, { workspaceId: origin.id })
  const otherBoard = createBoard(current.root, { workspaceId: current.id })
  const frame = sourceBoard.create({ kind: 'frame', title: 'Проект', x: 80, y: 80, width: 580, height: 410 })
  const originalText = 'Запись из исходной папки'
  const source = sourceBoard.create({ kind: 'markdown', title: 'План', parentId: frame.id, text: originalText,
    x: 75, y: 85, width: 360, height: 246 })
  const otherText = 'Запись другой папки с тем же названием'
  const other = otherBoard.create({ kind: 'markdown', title: source.title, text: otherText,
    x: 80, y: 80, width: 360, height: 246 })
  const looseNote = { id: 'file-' + Buffer.from('Loose.md').toString('base64url'),
    kind: 'markdown', title: 'Заметка без карточки', path: 'Loose.md' }
  await writeFile(join(current.root, looseNote.path), 'Файл без карточки на канвасе')
  const imageLabel = 'Иллюстрация из архива'
  const imageName = 'diagram.png'
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4yMAARAAIgAHj6JENKwAAAABJRU5ErkJggg==', 'base64')
  const chat = sourceBoard.create({ kind: 'chat', title: 'Архив с изображением', x: 720, y: 80 })
  const archived = sourceBoard.archiveChat(chat.id, { markdown: `Сводка\n\n![${imageLabel}](${imageName})` })
  const before = [sourceBoard.get(), otherBoard.get()]
  const boards = new Map([[origin.id, sourceBoard], [current.id, otherBoard]])
  browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1380, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(5000)
  const errors = []
  const pinnedReads = []
  let olderApi = false
  let fallbackReads = 0
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const request = route.request()
    const { origin: destination, pathname, searchParams } = new URL(request.url())
    const send = json => route.fulfill({ json })
    if (destination === base && request.method() === 'GET') {
      if (pathname === '/api/workspaces') return send({ workspaces: [origin, current] })
      const [, id, endpoint] = pathname.match(/^\/api\/workspaces\/(alpha|beta)\/(.+)$/u) ?? []
      const board = boards.get(id)
      if (endpoint === 'board') {
        if (olderApi && id === origin.id) fallbackReads += 1
        return send(board.get())
      }
      if (endpoint === 'folders') return send({ folders: [] })
      if (endpoint === 'project/chats') return send({ chats: [], nodes: [] })
      if (endpoint === 'models') return send({ models: [] })
      if (endpoint === 'markdown/links') return send({ documents: id === current.id ? [looseNote] : [], folders: [], edges: [] })
      if (id === origin.id && endpoint === `chat/${archived.id}/artifact`) return send(board.getArtifact(archived.id))
      if (id === origin.id && endpoint === `chat/${archived.id}/image` && searchParams.get('path') === imageName) {
        return route.fulfill({ contentType: 'image/png', body: image })
      }
      const note = endpoint?.match(/^(?:markdown\/([\w-]+)|nodes\/([\w-]+)\/markdown)$/u)
      if (note) return send(board.getMarkdown(note[1] ?? note[2]))
      const item = endpoint?.match(/^nodes\/([\w-]+)$/u)
      if (item) {
        pinnedReads.push({ workspaceId: id, nodeId: item[1] })
        if (olderApi) return route.fulfill({ status: 404, json: { message: 'Запрос не найден.' } })
        return send(board.getNode(item[1]))
      }
      if (!pathname.startsWith('/api/')) return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
    }
    errors.push(request.method() + ' ' + request.url())
    return route.abort()
  })

  const card = item => page.locator(`.react-flow__node-markdown[data-id="${item.id}"]`)
  const panels = page.getByRole('region', { name: 'Закреплённая карточка', exact: true })
  const panel = panels.filter({ hasText: originalText })
  const otherPanel = panels.filter({ hasText: otherText })
  const unpinButton = target => target.getByRole('button', { name: 'Открепить панель', exact: true })
  async function checkPanel() {
    await panel.getByText(source.title, { exact: true }).waitFor()
    await panel.getByText(origin.title, { exact: true }).waitFor()
    await panel.getByText(originalText, { exact: true }).waitFor()
    assert.equal(await panel.getByText(otherText, { exact: true }).count(), 0)
    assert.equal(await panel.count(), 1)
  }

  await page.goto(base + '/?workspace=' + origin.id)
  await card(source).locator('.media-node-heading').click({ button: 'right' })
  const menu = page.locator('.canvas-context-menu')
  await menu.waitFor()
  assert.equal(await menu.getByRole('menuitem', { name: /Закрепить|Открепить/u }).count(), 0)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await page.mouse.click(1260, 400)
  await page.locator('.react-flow__node.selected').waitFor({ state: 'detached' })
  const toolbar = page.getByRole('navigation', { name: 'Инструменты канваса' })
  const pinTool = toolbar.getByRole('button', { name: 'Закрепить', exact: true })
  assert.equal(await pinTool.getAttribute('aria-keyshortcuts'), 'F')
  const toolOrder = await toolbar.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')))
  assert.equal(toolOrder[toolOrder.indexOf('Граф') - 1], 'Закрепить')
  await pinTool.click()
  assert.equal(await pinTool.getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Escape')
  assert.equal(await pinTool.getAttribute('aria-pressed'), 'false')
  await pinTool.dispatchEvent('keydown', { key: 'а', code: 'KeyF', bubbles: true, cancelable: true })
  assert.equal(await pinTool.getAttribute('aria-pressed'), 'true')
  await card(source).locator('.media-node-heading').click()
  await checkPanel()
  assert.equal(await panels.count(), 1)
  assert.equal(await pinTool.getAttribute('aria-pressed'), 'false')
  const initial = await panel.boundingBox()
  assert.ok(initial && initial.x >= 0 && initial.x <= 32 && initial.y >= 0 && initial.y <= 160,
    'The panel should start in the upper-left corner')
  await page.locator('.workspace-switcher-trigger').click()
  await page.locator(`[data-folder="${current.id}"]`).click()
  await page.waitForURL(base + '/?workspace=' + current.id)
  await card(other).getByText(otherText, { exact: true }).waitFor()
  await checkPanel()
  assert.equal(await card(source).count(), 0)

  const start = await panel.boundingBox()
  const grip = await panel.locator('.pinned-panel-grip').boundingBox()
  assert.ok(start && grip)
  const drag = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }
  await page.mouse.move(drag.x, drag.y)
  await page.mouse.down()
  await page.mouse.move(drag.x + 150, drag.y + 180, { steps: 6 })
  await page.mouse.up()
  const moved = await panel.boundingBox()
  assert.ok(moved && moved.x > start.x + 100 && moved.y > start.y + 120)
  await card(other).locator('.media-node-heading').click({ position: { x: 240, y: 15 } })
  await card(other).and(page.locator('.react-flow__node.selected')).waitFor()
  await pinTool.click()
  await otherPanel.getByText(current.title, { exact: true }).waitFor()
  await checkPanel()
  assert.equal(await panels.count(), 2)
  const second = await otherPanel.boundingBox()
  assert.ok(second && (second.x !== start.x || second.y !== start.y))
  await otherPanel.getByRole('button', { name: 'Закреплённые карточки', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Закреплённые карточки', exact: true })
  await picker.getByRole('button', { name: new RegExp(origin.title, 'u') }).click()
  await picker.waitFor({ state: 'detached' })
  const order = locator => locator.evaluate(element => Number(getComputedStyle(element).zIndex))
  assert.ok(await order(panel) > await order(otherPanel))
  olderApi = true
  await page.reload()
  await card(other).waitFor()
  await checkPanel()
  await otherPanel.getByText(current.title, { exact: true }).waitFor()
  assert.equal(await panels.count(), 2)
  assert.ok(fallbackReads > 0)
  olderApi = false
  const restored = await panel.boundingBox()
  assert.ok(restored && Math.abs(restored.x - moved.x) <= 1 && Math.abs(restored.y - moved.y) <= 1)

  await panel.getByRole('button', { name: 'Показать на канвасе', exact: true }).click()
  await page.waitForURL(url => url.searchParams.get('workspace') === origin.id)
  await card(source).and(page.locator('.react-flow__node.selected')).waitFor()
  assert.equal(await card(other).count(), 0)
  await checkPanel()
  await otherPanel.getByText(current.title, { exact: true }).waitFor()
  assert.equal(await panels.count(), 2)
  await unpinButton(otherPanel).click()
  await otherPanel.waitFor({ state: 'detached' })
  await checkPanel()
  assert.equal(await panels.count(), 1)
  await page.reload()
  await card(source).and(page.locator('.react-flow__node.selected')).waitFor()
  await checkPanel()
  assert.equal(await panels.count(), 1)
  await panel.locator('.pinned-panel-body').focus()
  await page.keyboard.press('Delete')
  assert.equal(await page.getByRole('dialog').count(), 0)
  const unpin = unpinButton(panel)
  await pinTool.click()
  await panel.waitFor({ state: 'detached' })
  assert.equal(await pinTool.getAttribute('aria-pressed'), 'false')

  await card(source).getByRole('button', { name: 'Открыть заметку', exact: true }).click()
  const sourceTab = page.getByRole('tab', { name: source.title, exact: true, selected: true })
  await sourceTab.waitFor()
  await page.locator('.workspace-pane-actions').getByRole('button', { name: 'Закрепить поверх Orbiwise', exact: true }).click()
  await checkPanel()
  assert.deepEqual(new Set(pinnedReads.map(({ nodeId, workspaceId }) => `${workspaceId}/${nodeId}`)),
    new Set([`${origin.id}/${source.id}`, `${current.id}/${other.id}`]))

  await unpin.click()
  await panel.waitFor({ state: 'detached' })
  const lastRead = pinnedReads.length
  await page.reload()
  await sourceTab.waitFor()
  assert.equal(await panels.count(), 0)
  assert.equal(pinnedReads.length, lastRead)

  await page.getByRole('tab', { name: origin.title, exact: true }).click()
  await page.getByRole('button', { name: 'Показать всю доску', exact: true }).click()
  const archivedCard = page.locator(`.react-flow__node-chat[data-id="${archived.id}"]`)
  await archivedCard.locator('[data-canvas-title]').click()
  await archivedCard.and(page.locator('.react-flow__node.selected')).waitFor()
  await pinTool.click()
  const archivedPanel = panels.filter({ hasText: archived.title })
  await archivedPanel.getByText(archived.title, { exact: true }).waitFor()
  await page.locator('.workspace-switcher-trigger').click()
  await page.locator(`[data-folder="${current.id}"]`).click()
  await page.waitForURL(base + '/?workspace=' + current.id)
  const archivedImage = archivedPanel.getByRole('img', { name: imageLabel, exact: true })
  await archivedImage.evaluate(element => element.decode())
  const imageUrl = new URL(await archivedImage.evaluate(element => element.currentSrc))
  assert.equal(imageUrl.pathname, `/api/workspaces/${origin.id}/chat/${archived.id}/image`)
  assert.equal(imageUrl.searchParams.get('path'), imageName)
  await unpinButton(archivedPanel).click()
  await archivedPanel.waitFor({ state: 'detached' })

  await page.getByRole('button', { name: 'Новая вкладка', exact: true }).click()
  await page.getByRole('dialog', { name: 'Новая вкладка', exact: true })
    .getByRole('button', { name: looseNote.title, exact: true }).click()
  await page.getByRole('tab', { name: looseNote.title, exact: true, selected: true }).waitFor()
  assert.equal(await page.locator('.workspace-pane-actions').getByRole('button', { name: 'Закрепить поверх Orbiwise', exact: true }).count(), 0)

  await page.evaluate(pin => localStorage.setItem('orbiwise-floating-pin', JSON.stringify(pin)), {
    workspaceId: origin.id, nodeId: source.id, workspaceTitle: origin.title,
  })
  await page.reload()
  await checkPanel()
  assert.equal(await panels.count(), 1)
  await unpin.click()
  await panels.waitFor({ state: 'detached' })

  assert.deepEqual([sourceBoard.get(), otherBoard.get()], before)
  assert.equal(await readFile(join(origin.root, source.path), 'utf8'), originalText)
  assert.equal(await readFile(join(current.root, other.path), 'utf8'), otherText)
  assert.deepEqual(errors, [])
  console.log('Independent pinned panels, workspace isolation, reload and legacy pin restoration passed')
} finally {
  await browser?.close()
  await rm(root, { recursive: true, force: true })
}
