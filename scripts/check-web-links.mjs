// Run the built app and the workspace API against temporary files. No public page is fetched.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, webkit } from 'playwright-core'

const tmp = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-web-links-')))
const server = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: '0', CANVAS_VAULT_DIR: join(tmp, 'legacy'),
    CANVAS_WORKSPACES_DIR: join(tmp, 'boards'), CODEX_HOME: tmp, CANVAS_CODEX_BIN: join(tmp, 'no-codex') },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  async function request(path, body) {
    const response = await fetch(base + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const result = await response.json()
    assert.ok(response.ok, `${path}: ${response.status} ${result.message ?? ''}`)
    return result
  }
  const { workspace } = await request('/api/workspaces', { title: 'Проверка ссылок' })
  const scope = '/api/workspaces/' + workspace.id
  const note = await request(scope + '/nodes/import', {
    kind: 'markdown', name: 'Заметка.md', data: '', x: 80, y: 120, width: 320, height: 248,
  })
  const filesBefore = (await readdir(workspace.root)).sort()
  const url = 'https://example.test/guide?chapter=2#details'
  const otherURL = 'https://example.test/help'
  const preview = { title: 'Справочное руководство', description: 'Пример карточки с изображением', hasImage: true }
  const previewsByNode = new Map()
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4yMAARAAIgAHj6JENKwAAAABJRU5ErkJggg==', 'base64')
  browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1420, height: 920 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(7500)
  const errors = []
  const deletions = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  await page.context().route('**/*', route => {
    const request = route.request()
    const { origin, pathname, search } = new URL(request.url())
    if (origin === 'https://example.test' && pathname === '/guide' && search === '?chapter=2' && request.isNavigationRequest()) {
      return route.fulfill({ contentType: 'text/plain', body: 'Page opened' })
    }
    if (origin !== base) {
      errors.push('Unexpected request: ' + request.url())
      return route.abort()
    }
    if (pathname === scope + '/project/chats') return route.fulfill({ json: { chats: [], nodes: [] } })
    if (pathname.startsWith(scope + '/nodes/')) {
      if (pathname.endsWith('/link-preview')) {
        const id = pathname.split('/').at(-2)
        return route.fulfill({ json: previewsByNode.get(id) ?? preview })
      }
      if (pathname.endsWith('/link-image')) return route.fulfill({ contentType: 'image/png', body: image })
      if (request.method() === 'DELETE') {
        deletions.push(pathname)
        if (pathname.endsWith('/file')) return route.abort()
      }
    }
    return route.continue()
  })
  const canvas = page.locator('.board-flow')
  const links = canvas.locator('.media-node-link')
  const card = id => canvas.locator(`.react-flow__node[data-id="${id}"]`)
  const paste = text => page.evaluate(text => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    return !document.activeElement.dispatchEvent(event)
  }, text)

  await page.goto(base + '/?workspace=' + workspace.id)
  await card(note.id).waitFor()
  await page.mouse.click(1000, 230)
  assert.equal(await paste(url), true)
  await links.waitFor()
  const { nodes } = await request(scope + '/board')
  const link = nodes.find(node => node.kind === 'link')
  assert.ok(link)
  assert.equal(link.url, url)
  assert.equal(link.path, undefined)

  const linkCard = card(link.id)
  const title = linkCard.locator('[data-canvas-title]').filter({ hasText: preview.title })
  await title.waitFor()
  const thumbnail = linkCard.locator('img')
  await thumbnail.evaluate(image => image.decode())
  assert.equal(await thumbnail.evaluate(image => new URL(image.currentSrc).pathname), scope + '/nodes/' + link.id + '/link-image')
  await linkCard.getByText(preview.description, { exact: true }).waitFor()
  await linkCard.getByText('example.test', { exact: true }).waitFor()
  const exported = (await request(scope + '/canvas')).nodes.find(node => node.id === link.id)
  assert.equal(exported.type, 'link')
  assert.equal(exported.url, url)
  assert.equal(exported.file, undefined)

  await page.reload()
  await title.waitFor()
  const open = linkCard.getByRole('link', { name: 'Открыть ссылку', exact: true })
  assert.equal(await open.getAttribute('href'), url)
  assert.equal(await open.getAttribute('target'), '_blank')
  const [opened] = await Promise.all([page.waitForEvent('popup'), open.click()])
  await opened.waitForURL(url)
  await opened.close()

  const noteCard = card(note.id)
  await noteCard.getByRole('button', { name: 'Редактировать Markdown на канвасе', exact: true }).click()
  const input = noteCard.getByLabel('Текст Markdown')
  await input.click()
  const [savedNote] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === scope + '/markdown/' + note.id),
    paste(otherURL),
  ])
  assert.ok(savedNote.ok())
  assert.equal(await readFile(join(workspace.root, note.path), 'utf8'), otherURL)
  assert.equal(await links.count(), 1)
  await input.press('Escape')

  const toolbar = page.getByRole('navigation', { name: 'Инструменты канваса' })
  assert.equal(await toolbar.getByRole('button', { name: 'Чат', exact: true }).count(), 0)
  assert.equal(await toolbar.getByRole('button', { name: 'Связь', exact: true }).getAttribute('title'), 'Связь (C)')
  assert.equal(await page.getByRole('navigation', { name: 'Быстрые чаты' }).locator('button[data-chat-slot]').count(), 4)
  await toolbar.getByRole('button', { name: 'Ссылка', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Новая ссылка', exact: true })
  await dialog.getByLabel('URL страницы', { exact: true }).fill(otherURL)
  await dialog.getByRole('button', { name: 'Добавить ссылку', exact: true }).click()
  await links.nth(1).waitFor()
  const manual = (await request(scope + '/board')).nodes.find(node => node.kind === 'link' && node.url === otherURL)
  assert.ok(manual)

  await title.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Удалить ссылку…', exact: true }).click()
  const remove = page.getByRole('dialog', { name: 'Удалить ссылку?', exact: true })
  await remove.waitFor()
  assert.equal(await remove.getByRole('button', { name: 'В Корзину', exact: true }).count(), 0)
  const [deleted] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'DELETE' &&
      new URL(response.url()).pathname === scope + '/nodes/' + link.id + '/link'),
    remove.getByRole('button', { name: 'Удалить ссылку', exact: true }).click(),
  ])
  assert.ok(deleted.ok())
  assert.deepEqual(deleted.request().postDataJSON(), { url })
  await linkCard.waitFor({ state: 'detached' })
  assert.deepEqual(deletions, [scope + '/nodes/' + link.id + '/link'])
  assert.deepEqual((await readdir(workspace.root)).sort(), filesBefore)
  assert.equal(await readFile(join(workspace.root, note.path), 'utf8'), otherURL)
  assert.deepEqual((await request(scope + '/canvas')).nodes.filter(node => node.type === 'link').map(node => node.url), [otherURL])

  const videoURL = 'https://youtu.be/aBcDeFgHiJ0?t=37'
  const documentURL = 'https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/edit?tab=t.0#heading=h.demo'
  const video = await request(scope + '/nodes', { kind: 'link', url: videoURL, x: 470, y: 440 })
  const googleDoc = await request(scope + '/nodes', { kind: 'link', url: documentURL, x: 870, y: 440 })
  const videoPreview = { title: 'Запись демонстрации', description: 'Короткий обзор', hasImage: true }
  previewsByNode.set(video.id, videoPreview)
  previewsByNode.set(googleDoc.id, { title: 'docs.google.com', description: '', hasImage: false })
  const googlePreview = page.waitForResponse(response =>
    new URL(response.url()).pathname === `${scope}/nodes/${googleDoc.id}/link-preview`)
  await page.reload()
  await page.getByRole('button', { name: 'Показать всю доску', exact: true }).click()
  const videoCard = card(video.id)
  await videoCard.locator('[data-canvas-title]').filter({ hasText: videoPreview.title }).waitFor()
  await videoCard.getByText('YouTube', { exact: true }).waitFor()
  const playVideo = videoCard.getByRole('link', { name: 'Открыть видео на YouTube', exact: true })
  assert.equal(await playVideo.getAttribute('href'), videoURL)
  const videoImage = videoCard.locator('img')
  await videoImage.evaluate(image => image.decode())
  assert.equal(await videoImage.evaluate(image => new URL(image.currentSrc).pathname), scope + '/nodes/' + video.id + '/link-image')

  assert.ok((await googlePreview).ok())
  const documentCard = card(googleDoc.id)
  const documentTitle = documentCard.locator('[data-canvas-title]')
  await documentTitle.filter({ hasText: 'Документ Google' }).waitFor()
  await documentCard.getByText('Google Docs', { exact: true }).waitFor()
  await documentCard.getByText('Название страницы недоступно', { exact: true }).waitFor()
  assert.equal(await documentCard.locator('img').count(), 0)
  await documentCard.locator('.media-node-heading').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Переименовать ссылку', exact: true }).click()
  const rename = page.getByRole('dialog', { name: 'Переименовать ссылку', exact: true })
  const customTitle = 'Документ для обсуждения'
  await rename.getByLabel('Название', { exact: true }).fill(customTitle)
  await rename.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await rename.waitFor({ state: 'hidden' })
  await documentTitle.filter({ hasText: customTitle }).waitFor()
  const renamed = (await request(scope + '/board')).nodes.find(node => node.id === googleDoc.id)
  assert.equal(renamed.title, customTitle)
  assert.equal(renamed.url, documentURL)
  await page.reload()
  await documentTitle.filter({ hasText: customTitle }).waitFor()
  assert.equal(await documentCard.getByRole('link', { name: 'Открыть ссылку', exact: true }).getAttribute('href'), documentURL)
  assert.deepEqual((await readdir(workspace.root)).sort(), filesBefore)
  assert.deepEqual(errors, [])
  console.log('Canvas link paste, manual URL entry, provider previews, rename, export, opening and removal passed')
} finally {
  await browser?.close()
  if (server.kill()) await once(server, 'exit')
  await rm(tmp, { recursive: true, force: true })
}
