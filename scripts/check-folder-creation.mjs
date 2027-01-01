// Intercept API calls and use the real board writer on a disposable directory.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createBoard } from '../server/board.js'

const { chromium, webkit } = createRequire(import.meta.url)('playwright-core')
const dist = resolve(process.argv[2] ?? 'dist')
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
const root = await realpath(await mkdtemp(join(tmpdir(), 'orbis-folder-menu-')))
try {
  const board = createBoard(root)
  const page = await browser.newPage({ viewport: { width: 1100, height: 750 } })
  page.setDefaultTimeout(4500)
  const errors = []
  const openedFolders = []
  const workspaces = [{ id: 'test', title: 'Проверка', root }]
  let nestedBoard
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const req = route.request()
    const { pathname } = new URL(req.url())
    const send = json => route.fulfill({ json })
    if (pathname === '/api/workspaces' && req.method() === 'GET') return send({ workspaces })
    if (pathname === '/api/workspaces' && req.method() === 'POST' && nestedBoard) {
      openedFolders.push(req.postDataJSON().path)
      const workspace = { id: 'nested', title: 'Вложенная рамка', root: nestedBoard.get().root }
      workspaces.push(workspace)
      return send({ workspace })
    }
    const api = pathname.replace(/^\/api\/workspaces\/(?:test|nested)\//u, '/')
    if (api === '/board') return send((pathname.startsWith('/api/workspaces/nested/') ? nestedBoard : board).get())
    if (api === '/project/chats') return send({ chats: [], nodes: [] })
    if (api === '/models') return send({ models: [] })
    if (api === '/markdown/links') return send({ documents: [], folders: [], edges: [] })
    if (api === '/nodes' && req.method() === 'POST') return send(board.create(req.postDataJSON()))
    if (api.startsWith('/nodes/') && api.endsWith('/image') && req.method() === 'GET') {
      const image = board.getNode(api.split('/')[2])
      return route.fulfill({ path: join(root, image.path), contentType: 'image/png' })
    }
    if (api.startsWith('/nodes/') && req.method() === 'PATCH') return send(board.update(api.split('/').pop(), req.postDataJSON()))
    if (pathname.startsWith('/api/')) {
      errors.push(req.method() + ' ' + pathname)
      return route.abort()
    }
    return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
  })
  const panel = page.locator('#canvas-inspector')
  const menu = page.locator('.canvas-context-menu')
  const entry = name => panel.getByRole('button', { name, exact: true })
  const create = menu.getByRole('menuitem', { name: 'Создать папку', exact: true })
  const rightClick = { button: 'right' }
  async function blank() {
    const box = await panel.boundingBox()
    await page.mouse.click(box.x + 55, box.y + box.height - 18, rightClick)
    await create.waitFor()
    assert.equal(await menu.locator('button').count(), 1)
  }
  async function submit(name, parent = '') {
    const dialog = page.getByRole('dialog', { name: 'Новая папка' })
    assert.equal(await dialog.locator('p').textContent(), parent || 'Корень папки')
    await dialog.getByLabel('Название').fill(name)
    await page.keyboard.press('Enter')
    await entry(name).waitFor()
    await page.waitForFunction(title => document.activeElement?.textContent === title, name)
    assert.ok((await stat(join(root, parent, name))).isDirectory())
  }
  await page.goto('http://127.0.0.1/?workspace=test')
  await panel.getByText('Папок, заметок и чатов пока нет.').click(rightClick)
  await create.waitFor()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await page.keyboard.press('Shift+F10')
  await create.click()
  await page.getByRole('button', { name: 'Отмена' }).click()
  assert.equal(board.get().nodes.length, 0)
  await blank()
  if (process.argv[3]) await panel.screenshot({ path: resolve(process.argv[3]) })
  await create.click()
  await submit('Планы')
  await blank()
  await create.click()
  await submit('Задачи')
  const [first, second] = board.get().nodes
  assert.ok(first.y + first.height < second.y)
  await entry('Планы').click(rightClick)
  await menu.getByRole('menuitem', { name: 'Открыть папку' }).waitFor()
  await menu.getByRole('menuitem', { name: 'Создать подпапку' }).click()
  await submit('Январь', 'Планы')
  await entry('Свернуть папку «Планы»').click()
  await entry('Планы').click(rightClick)
  await menu.getByRole('menuitem', { name: 'Создать подпапку' }).click()
  await submit('Февраль', 'Планы')
  const grown = board.get().nodes.find(item => item.id === first.id)
  const child = board.get().nodes.find(item => item.title === 'Февраль')
  assert.ok(grown.height > first.height && grown.height >= child.y + child.height)
  await page.waitForFunction(({ id, height }) =>
    document.querySelector('.react-flow__node[data-id="' + id + '"]')?.offsetHeight === height,
  { id: grown.id, height: grown.height })
  await entry('Январь').click()
  await panel.locator('.frame-inspector').waitFor()
  await blank()
  await create.click()
  await submit('Отчёты', 'Планы/Январь')
  await page.setViewportSize({ width: 510, height: 750 })
  await page.reload()
  await panel.locator('.frame-inspector').waitFor()
  assert.equal(await panel.getAttribute('aria-label'), 'Январь')
  await page.getByRole('button', { name: 'Закрыть карточку' }).click()
  await page.locator('.canvas-navigator-toggle').click()
  await entry('Отчёты').waitFor()
  const branches = panel.locator('.tree-branch:visible')
  const guides = await branches.evaluateAll(elements => elements.map(element => {
    const guide = getComputedStyle(element, '::before')
    return { content: guide.content, border: guide.borderInlineStartWidth,
      x: element.getBoundingClientRect().left + parseFloat(guide.insetInlineStart) }
  }))
  assert.equal(guides.length, 2)
  for (const guide of guides) {
    assert.notEqual(guide.content, 'none')
    assert.equal(guide.border, '1px')
  }
  assert.equal(guides[1].x - guides[0].x, 17)
  await entry('Свернуть папку «Январь»').click()
  await entry('Отчёты').waitFor({ state: 'hidden' })
  assert.equal(await branches.count(), 1)
  await entry('Развернуть папку «Январь»').click()
  await entry('Отчёты').waitFor()
  await blank()
  await create.click()
  await submit('Материалы')

  const frame = board.create({ kind: 'frame', title: 'Выбор рамки', x: 1800, y: 1800, width: 700, height: 440 })
  const nested = board.create({ kind: 'frame', title: 'Вложенная рамка', parentId: frame.id, x: 110, y: 100, width: 380, height: 230 })
  const sticky = board.create({ kind: 'sticky', title: 'Карточка внутри', parentId: nested.id, x: 30, y: 65, width: 170, height: 110 })
  nestedBoard = createBoard(join(root, nested.path))
  await page.setViewportSize({ width: 1420, height: 750 })
  await page.addInitScript(() => {
    localStorage.removeItem('orbiwise-canvas-view:test')
    localStorage.setItem('orbiwise-viewport:test', JSON.stringify({ x: -1690, y: -1770, zoom: 1 }))
  })
  await page.reload()

  const node = item => page.locator(`.react-flow__node[data-id="${item.id}"]`)
  const selected = page.locator('.react-flow__node.selected')
  async function pointInside(item, x, y) {
    const box = await node(item).boundingBox()
    assert.ok(box)
    return { x: box.x + box.width * x, y: box.y + box.height * y }
  }
  async function selectInterior(item, point) {
    await page.mouse.click(point.x, point.y)
    await node(item).and(selected).waitFor()
    assert.deepEqual(await selected.evaluateAll(nodes => nodes.map(node => node.dataset.id)), [item.id])
  }
  async function resizeFrame(item, dx, dy) {
    const handle = node(item).locator('.canvas-resize-handle.bottom.right')
    await handle.waitFor()
    const box = await handle.boundingBox()
    assert.ok(box)
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    const [saved] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'PATCH' &&
        new URL(response.url()).pathname === '/api/workspaces/test/nodes/' + item.id),
      (async () => {
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + dx, y + dy, { steps: 8 })
        await page.mouse.up()
      })(),
    ])
    assert.ok(saved.ok())
    const updated = board.getNode(item.id)
    assert.equal(updated.x, item.x)
    assert.equal(updated.y, item.y)
    return updated
  }

  await node(frame).waitFor()
  await selectInterior(frame, await pointInside(frame, 0.8, 0.55))
  const larger = await resizeFrame(frame, 54, 38)
  assert.ok(larger.width > frame.width && larger.height > frame.height)
  const smaller = await resizeFrame(frame, -86, -62)
  assert.ok(smaller.width < frame.width && smaller.height < frame.height)
  assert.deepEqual(board.getNode(nested.id), nested)

  const nestedInterior = await pointInside(nested, 0.83, 0.64)
  await selectInterior(nested, nestedInterior)
  await node(nested).locator('.canvas-resize-handle.bottom.right').waitFor()
  const stickyText = node(sticky).locator('textarea.sticky-text')
  await stickyText.click()
  assert.equal(await stickyText.evaluate(element => element === document.activeElement), true)
  await node(sticky).getByRole('button', { name: `Переименовать стикер «${sticky.title}»` }).click()
  const stickyTitle = node(sticky).getByLabel('Название стикера')
  assert.equal(await stickyTitle.inputValue(), sticky.title)
  await stickyTitle.press('Escape')
  await page.mouse.click(1250, 165)
  await selected.waitFor({ state: 'detached' })
  assert.equal(openedFolders.length, 0)

  const tool = page.getByRole('navigation', { name: 'Инструменты канваса' })
    .getByRole('button', { name: 'Папка', exact: true })
  assert.equal(await tool.getAttribute('aria-keyshortcuts'), '6')
  await page.keyboard.press('Digit6')
  assert.equal(await tool.getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Escape')
  assert.equal(await tool.getAttribute('aria-pressed'), 'false')
  await page.keyboard.press('Digit6')
  const canvasPoint = { x: 1000, y: 590 }
  const viewport = await page.locator('.react-flow__viewport').boundingBox()
  assert.ok(viewport)
  await page.mouse.click(canvasPoint.x, canvasPoint.y)
  const placement = page.getByRole('dialog', { name: 'Новая папка' })
  await placement.getByLabel('Название').fill('Архив с клавиатуры')
  await page.keyboard.press('Enter')
  await page.locator('.frame-heading').getByText('Архив с клавиатуры', { exact: true }).waitFor()
  assert.equal(await tool.getAttribute('aria-pressed'), 'false')
  const placed = board.get().nodes.find(item => item.title === 'Архив с клавиатуры')
  assert.equal(placed?.kind, 'frame')
  const x = canvasPoint.x - viewport.x
  const y = canvasPoint.y - viewport.y
  assert.ok(x >= placed.x && x <= placed.x + placed.width && y >= placed.y && y <= placed.y + placed.height)

  await page.setViewportSize({ width: 650, height: 750 })
  await page.reload()
  await node(nested).waitFor()
  const narrowInterior = await pointInside(nested, 0.13, 0.86)
  assert.ok(narrowInterior.x < 280, 'The click should be inside the area covered by the narrow inspector')
  await selectInterior(nested, narrowInterior)
  await node(nested).locator('.canvas-resize-handle.bottom.right').waitFor()
  assert.equal(await page.locator('#canvas-inspector.inspector-visible').count(), 0)
  await page.mouse.dblclick(narrowInterior.x, narrowInterior.y)
  await page.waitForURL('http://127.0.0.1/?workspace=nested')
  await page.getByRole('tab', { name: 'Вложенная рамка', exact: true }).waitFor()
  assert.deepEqual(openedFolders.map(path => resolve(path)), [join(root, nested.path)])

  const pictureBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0u8AAAAASUVORK5CYII=', 'base64')
  const fileName = 'Изображение.PNG'
  const insidePath = `${frame.path}/${fileName}`
  await writeFile(join(root, insidePath), pictureBytes)
  const photo = board.syncFolder().nodes.find(item => item.path === insidePath)
  board.update(photo.id, { x: 470, y: 310, width: 150, height: 110 })
  await page.setViewportSize({ width: 1420, height: 750 })
  await page.goto('http://127.0.0.1/?workspace=test')

  const picture = node(photo).locator('.media-node-picture img')
  const photoEntry = entry(photo.title)
  async function checkPictureTree(path, parentId) {
    await photoEntry.waitFor()
    assert.equal(await photoEntry.getAttribute('title'), path)
    assert.equal(await photoEntry.evaluate(element => element.closest('.tree-branch')?.id ?? null),
      parentId ? 'folder-children-' + parentId : null)
  }
  async function dragPicture(target, firstMove) {
    await picture.waitFor()
    await picture.evaluate(element => element.decode())
    const box = await picture.boundingBox()
    assert.ok(box)
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    if (firstMove) {
      const before = await node(photo).boundingBox()
      await page.mouse.move(x + 7, y)
      await page.waitForFunction(({ id, left }) =>
        document.querySelector(`.react-flow__node[data-id="${id}"]`)?.getBoundingClientRect().left > left + 3,
      { id: photo.id, left: before.x })
      assert.deepEqual(await readFile(join(root, insidePath)), pictureBytes)
    }
    await page.mouse.move(target.x, target.y, { steps: 10 })
    const [saved] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'PATCH' &&
        new URL(response.url()).pathname === '/api/workspaces/test/nodes/' + photo.id),
      page.mouse.up(),
    ])
    assert.ok(saved.ok())
  }

  await checkPictureTree(insidePath, frame.id)
  await picture.click()
  await node(photo).and(selected).waitFor()
  assert.equal(board.getNode(photo.id).path, insidePath)
  await page.mouse.click(1250, 165)
  await selected.waitFor({ state: 'detached' })
  assert.equal(await node(photo).and(selected).count(), 0)
  const frameBox = await node(frame).boundingBox()
  assert.ok(frameBox)
  const pictureY = frameBox.y + 385
  await dragPicture({ x: frameBox.x + frameBox.width + 140, y: pictureY }, true)
  assert.equal(board.getNode(photo.id).parentId, null)
  assert.equal(board.getNode(photo.id).path, fileName)
  assert.deepEqual(await readFile(join(root, fileName)), pictureBytes)
  await assert.rejects(stat(join(root, insidePath)), { code: 'ENOENT' })

  await page.reload()
  await checkPictureTree(fileName, null)
  await picture.waitFor()
  const movedBox = await node(photo).boundingBox()
  assert.ok(movedBox && movedBox.x > frameBox.x + frameBox.width, 'The same card must stay outside the folder after reload')
  assert.equal(await page.locator('.media-node-picture img').count(), 1)

  await dragPicture({ x: frameBox.x + 535, y: pictureY })
  assert.equal(board.getNode(photo.id).parentId, frame.id)
  assert.equal(board.getNode(photo.id).path, insidePath)
  assert.deepEqual(await readFile(join(root, insidePath)), pictureBytes)
  await assert.rejects(stat(join(root, fileName)), { code: 'ENOENT' })
  await page.mouse.click(1250, 165)
  await checkPictureTree(insidePath, frame.id)

  assert.deepEqual(errors, [])
  console.log('Folder creation, nested paths, frame selection and resizing, double-click navigation, and image dragging passed')
} finally {
  await browser.close()
  await rm(root, { recursive: true, force: true })
}
