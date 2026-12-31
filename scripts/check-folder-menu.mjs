// Exercise the folder switcher against a synthetic catalog without touching disk.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const { chromium, webkit } = createRequire(import.meta.url)('playwright-core')
const dist = resolve(process.argv[2] ?? 'dist')
const browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
const workspaces = [
  { id: 'a', title: 'План запуска', root: '/example/План запуска' },
  { id: 'b', title: 'Исследования', root: '/example/Исследования' },
  { id: 'c', title: 'Интервью', root: '/example/Исследования/Интервью', parentWorkspaceId: 'b', pathFromParent: 'Интервью' },
]
const unopened = { title: 'Материалы', path: 'Материалы', root: '/example/Исследования/Материалы' }
const grandchild = { title: 'Черновики', path: 'Материалы/Черновики', root: unopened.root + '/Черновики' }
const opened = { id: 'd', title: unopened.title, root: unopened.root, parentWorkspaceId: 'b', pathFromParent: unopened.path }
const unopenedWindow = { title: 'Справочник', path: 'Справочник', root: '/example/Исследования/Справочник' }
const openedWindow = { id: 'e', title: unopenedWindow.title, root: unopenedWindow.root, parentWorkspaceId: 'b', pathFromParent: unopenedWindow.path }
const localCard = { id: 'local-card', kind: 'sticky', title: 'На отдельном канвасе', text: 'Только во вложенной папке',
  parentId: null, x: 80, y: 80, width: 280, height: 190 }
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 750 } })
  page.setDefaultTimeout(4000)
  const errors = []
  const attachPaths = []
  const folderReads = []
  const windowNavigations = []
  let discover = false
  page.on('pageerror', e => errors.push(e.message))
  page.context().on('page', popup => popup.on('pageerror', error => errors.push(error.message)))
  await page.context().route('**/*', route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    const send = (json, status = 200) => route.fulfill({ json, status })
    if (discover && req.method() === 'POST' && pathname === '/api/workspaces') {
      const { path } = req.postDataJSON()
      const workspace = [opened, openedWindow].find(item => item.root === path)
      if (workspace) {
        attachPaths.push(path)
        if (!workspaces.includes(workspace)) workspaces.push(workspace)
        return send({ workspace }, 201)
      }
    }
    if (req.method() !== 'GET') {
      errors.push(req.method() + ' ' + pathname)
      return route.abort()
    }
    if (pathname === '/api/workspaces') return send({ workspaces })
    if (pathname === '/' && searchParams.get('window') === 'workspace') {
      windowNavigations.push({ id: searchParams.get('workspace'), folder: searchParams.get('folder') })
    }
    const [, id, endpoint] = pathname.match(/^\/api\/workspaces\/([^/]+)\/(.+)$/u) ?? []
    if (endpoint === 'board') return send({ root: workspaces.find(item => item.id === id).root,
      nodes: id === opened.id ? [localCard] : [], edges: [] })
    if (id === opened.id && endpoint === 'nodes/' + localCard.id) return send(localCard)
    if (endpoint === 'folders') {
      const path = searchParams.get('path') ?? ''
      folderReads.push({ id, path })
      if (discover && id === 'b' && path === '') {
        const registered = { title: workspaces[2].title, root: workspaces[2].root, path: workspaces[2].pathFromParent, workspaceId: 'c' }
        const discoverFolder = (folder, workspace) => workspaces.includes(workspace) ? { ...folder, workspaceId: workspace.id } : folder
        return send({ folders: [registered, discoverFolder(unopened, opened), discoverFolder(unopenedWindow, openedWindow)] })
      }
      return send({ folders: discover && id === 'b' && path === unopened.path ? [grandchild] : [] })
    }
    if (endpoint === 'project/chats') return send({ chats: [], nodes: [] })
    if (endpoint === 'markdown/links') return send({ documents: [], edges: [] })
    return route.fulfill({ path: dist + (pathname === '/' ? '/index.html' : pathname) })
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const more = name => button('Действия с папкой «' + name + '»')
  const trigger = page.locator('.workspace-switcher-trigger')
  const panel = page.locator('.workspace-switcher-panel')
  const windowTitle = 'Открыть канвас в новом окне'
  const windowTrigger = button(windowTitle)
  const windowPicker = page.getByRole('region', { name: windowTitle, exact: true })
  const shot = async name => {
    if (process.argv[3]) await panel.screenshot({ path: resolve(process.argv[3], name + '.png') })
  }
  async function hide(name) {
    await more(name).click()
    await button('Убрать из списка').click()
    await more(name).waitFor({ state: 'detached' })
    assert.equal(await panel.isVisible(), true)
  }
  await page.goto('http://127.0.0.1/?workspace=c')
  await trigger.click()
  await shot('menu')
  await more('Исследования').click()
  assert.equal(await panel.getByRole('button', { name: /в новом окне/u }).count(), 0)
  await shot('actions')
  await page.keyboard.press('Escape')
  await more('Исследования').waitFor()
  await hide('Исследования')
  assert.equal(await more('Интервью').locator('..').getAttribute('aria-level'), '1')
  assert.equal(await page.locator('.workspace-switcher-parent').getAttribute('title'), 'К родительской доске «Исследования»')
  await hide('Интервью')
  assert.equal((await trigger.textContent()).trim(), 'Интервью')
  assert.equal(new URL(page.url()).search, '?workspace=c')
  await page.reload()
  await trigger.click()
  assert.equal(await panel.locator('[data-folder]').count(), 1)
  await hide('План запуска')
  await button('Скрытые папки · 3').click()
  await shot('hidden')
  await button('Вернуть в список «Исследования»').click()
  await more('Исследования').click()
  await button(process.platform === 'win32' ? 'В Корзину…' : 'В Корзину macOS…').click()
  await button('В Корзину').waitFor()
  await button('Отмена').click()
  await trigger.click()
  await button('Закрыть папку').click()
  const start = page.getByRole('navigation', { name: 'Мои папки' })
  const startChild = start.getByRole('button', { name: 'Интервью', exact: true })
  await startChild.waitFor()
  assert.equal(await startChild.locator('..').getAttribute('aria-level'), '2')
  assert.equal(await start.getByRole('button', { name: 'Исследования', exact: true }).locator('..').getAttribute('aria-level'), '1')
  await startChild.click()
  await trigger.click()
  await more('Интервью').waitFor()
  assert.equal(await panel.locator('[data-folder]').count(), 2)
  assert.equal(await more('Интервью').locator('..').getAttribute('aria-level'), '2')

  discover = true
  await page.evaluate(() => localStorage.removeItem('orbiwise-hidden-workspace-ids'))
  await page.goto('http://127.0.0.1/?workspace=b')
  await trigger.click()
  const primary = panel.getByRole('list', { name: 'Основная доска', exact: true })
  await primary.getByRole('button', { name: 'Исследования', exact: true }).waitFor()
  await panel.getByText('Другие доски', { exact: true }).waitFor()
  const child = panel.getByRole('button', { name: unopened.title, exact: true })
  await child.waitFor()
  assert.equal(await child.locator('..').getAttribute('aria-level'), '2')
  assert.equal(await panel.locator('[data-folder="b"]').locator('..').getAttribute('aria-level'), '1')
  await panel.getByRole('button', { name: `Развернуть «${unopened.title}»`, exact: true }).click()
  const discovered = panel.getByRole('button', { name: grandchild.title, exact: true })
  await discovered.waitFor()
  assert.equal(await discovered.locator('..').getAttribute('aria-level'), '3')
  assert.ok(folderReads.some(({ id, path }) => id === 'b' && path === unopened.path))
  assert.deepEqual(attachPaths, [])
  assert.ok(!workspaces.includes(opened))

  await child.click()
  await page.waitForURL('http://127.0.0.1/?workspace=' + opened.id)
  await page.getByRole('tab', { name: opened.title, exact: true }).waitFor()
  const ownCard = page.locator(`.react-flow__node[data-id="${localCard.id}"]`)
  await ownCard.waitFor()
  assert.equal(await ownCard.getByRole('textbox').inputValue(), localCard.text)
  assert.deepEqual(attachPaths, [unopened.root])
  const back = page.locator('.workspace-switcher-parent')
  assert.equal((await back.textContent()).trim(), 'Исследования')
  await back.click()
  await page.waitForURL('http://127.0.0.1/?workspace=b')
  await trigger.click()
  await panel.locator(`[data-folder="${opened.id}"]`).waitFor()
  assert.equal(await child.count(), 1)
  assert.equal(await ownCard.count(), 0)
  assert.deepEqual(attachPaths, [unopened.root])

  const primaryURL = 'http://127.0.0.1/?workspace=b'
  const primaryTab = page.getByRole('tab', { name: 'Исследования', exact: true, selected: true })
  const primaryPins = [{ workspaceId: opened.id, nodeId: localCard.id, title: localCard.title, workspaceTitle: opened.title,
    slot: 0, position: { left: 620, top: 100 } }]
  await page.evaluate(pins => localStorage.setItem('orbiwise-floating-pin', JSON.stringify(pins)), primaryPins)
  await page.reload()
  const pinned = page.getByRole('region', { name: 'Закреплённая карточка', exact: true })
  await pinned.getByText(localCard.text, { exact: true }).waitFor()

  assert.equal(await windowTrigger.count(), 1)
  const switcherBounds = await trigger.boundingBox()
  const windowBounds = await windowTrigger.boundingBox()
  assert.ok(switcherBounds && windowBounds && windowBounds.x >= switcherBounds.x + switcherBounds.width)
  await windowTrigger.click()
  await windowPicker.waitFor()
  await page.keyboard.press('Escape')
  await windowPicker.waitFor({ state: 'hidden' })
  assert.ok(await windowTrigger.evaluate(element => element === document.activeElement))

  async function openPopup(item) {
    if (!await windowPicker.isVisible()) await windowTrigger.click()
    const [popup] = await Promise.all([
      page.context().waitForEvent('page', { timeout: 4000 }),
      windowPicker.getByRole('button', { name: item, exact: true }).click(),
    ])
    popup.setDefaultTimeout(4000)
    return popup
  }
  async function checkPrimary() {
    await primaryTab.waitFor()
    assert.equal(page.url(), primaryURL)
    assert.equal(await page.evaluate(() => localStorage.getItem('orbiwise-last-workspace')), 'b')
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('orbiwise-floating-pin'))), primaryPins)
  }
  async function openInWindow(workspace) {
    const popup = await openPopup(workspace.title)
    await popup.waitForURL(`http://127.0.0.1/?workspace=${workspace.id}&window=workspace`)
    await popup.getByRole('tab', { name: workspace.title, exact: true, selected: true }).waitFor()
    await checkPrimary()
    return popup
  }

  const registeredPopup = await openInWindow(opened)
  const popupCard = registeredPopup.locator(`.react-flow__node[data-id="${localCard.id}"]`)
  await popupCard.waitFor()
  assert.equal(await popupCard.getByRole('textbox').inputValue(), localCard.text)
  assert.equal(await registeredPopup.getByRole('region', { name: 'Закреплённая карточка', exact: true }).count(), 0)
  assert.equal(await ownCard.count(), 0)
  const hand = button('Рука')
  await hand.click()
  assert.equal(await hand.getAttribute('aria-pressed'), 'true')
  assert.equal(registeredPopup.isClosed(), false)
  await page.keyboard.press('Escape')
  assert.equal(await hand.getAttribute('aria-pressed'), 'false')
  await registeredPopup.close()
  assert.deepEqual(attachPaths, [unopened.root])
  assert.deepEqual(windowNavigations, [{ id: opened.id, folder: null }])

  const newPopup = await openInWindow(openedWindow)
  await newPopup.close()
  assert.deepEqual(attachPaths, [unopened.root, unopenedWindow.root])
  assert.deepEqual(windowNavigations.slice(1), [
    { id: 'b', folder: unopenedWindow.path }, { id: openedWindow.id, folder: null },
  ])
  await page.reload()
  const reopened = await openInWindow(openedWindow)
  await reopened.close()
  assert.deepEqual(attachPaths, [unopened.root, unopenedWindow.root])
  assert.deepEqual(windowNavigations.slice(3), [{ id: openedWindow.id, folder: null }])
  const otherFolder = await openPopup('Выбрать другую папку…')
  await otherFolder.waitForURL('http://127.0.0.1/?window=workspace')
  await otherFolder.getByRole('heading', { name: 'Выбери рабочую папку', exact: true }).waitFor()
  await otherFolder.close()
  assert.deepEqual(windowNavigations.slice(4), [{ id: null, folder: null }])
  assert.deepEqual(attachPaths, [unopened.root, unopenedWindow.root])
  await checkPrimary()
  await pinned.getByText(localCard.text, { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Folder hiding, nested discovery, separate canvases and independent workspace windows passed')
} finally {
  await browser.close()
}
