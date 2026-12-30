// Build a tiny local PowerPoint fixture and exercise the real HTTP and rendering pipeline.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, webkit } from 'playwright-core'

// Independent of PowerPoint, external downloads and project data. Use native
// DrawingML shapes and Russian text to catch empty slide conversions.
async function makeDeck(root) {
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const rels = 'http://schemas.openxmlformats.org/package/2006/relationships'
  const ns = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + office + '"'
  const dir = join(root, 'ooxml')
  const save = async (path, xml) => {
    const file = join(dir, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, '<?xml version="1.0" encoding="UTF-8"?>' + xml)
  }
  const themes = [
    ['171844', '80F5D4', '6970F7', 'FFFFFF', 'Первая орбита', 'Старт экспедиции'],
    ['FFDBB8', 'B34024', 'FF957B', '401935', 'Сближение', 'Встреча двух спутников'],
    ['0B433D', 'FFDE88', '249581', 'FFFFFF', 'Возвращение', 'Посадка в океане'],
  ]
  const all = fn => themes.map((_, i) => fn(i + 1)).join('')
  await save('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    all(n => `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`) + '</Types>')
  await save('_rels/.rels', `<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`)
  await save('ppt/_rels/presentation.xml.rels', `<Relationships xmlns="${rels}">` +
    all(n => `<Relationship Id="rId${n}" Type="${office}/slide" Target="slides/slide${n}.xml"/>`) + '</Relationships>')
  await save('ppt/presentation.xml', `<p:presentation ${ns}><p:sldIdLst>` +
    all(n => `<p:sldId id="${255 + n}" r:id="rId${n}"/>`) +
    '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>')

  for (const [i, [bg, accent, planet, ink, title, caption]] of themes.entries()) {
    let id = 1
    const fill = hex => hex ? `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>` : '<a:noFill/>'
    const shape = (kind, x, y, w, h, color, stroke = '', content = '') => {
      id++
      return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>
        <a:xfrm><a:off x="${x * 12700}" y="${y * 12700}"/><a:ext cx="${w * 12700}" cy="${h * 12700}"/></a:xfrm>
        <a:prstGeom prst="${kind}"><a:avLst/></a:prstGeom>${fill(color)}<a:ln w="15875">${fill(stroke)}</a:ln>
        </p:spPr>${content}</p:sp>`
    }
    const label = (text, y, size, color) => shape('rect', 58, y, 560, size * 2, '', '',
      `<p:txBody><a:bodyPr anchor="t" lIns="0" tIns="0" rIns="0" bIns="0"/><a:lstStyle/><a:p>
      <a:r><a:rPr lang="ru-RU" sz="${size * 100}" b="1">${fill(color)}<a:latin typeface="Arial"/></a:rPr>
      <a:t>${text}</a:t></a:r></a:p></p:txBody>`)
    const disc = (x, y, r, color, border) => shape('ellipse', x - r, y - r, r * 2, r * 2, color, border)
    await save(`ppt/slides/slide${i + 1}.xml`, `<p:sld ${ns}><p:cSld><p:bg><p:bgPr>${fill(bg)}</p:bgPr></p:bg>
      <p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
      ${disc(780, 264, 260, '', planet)}${disc(780, 264, 199, '', accent)}${disc(780, 264, 135, planet)}
      ${disc(810, 245, 105, accent)}${disc(625, 139, 23, ink)}${disc(780, 463, 10, ink)}${disc(542, 369, 6, accent)}
      ${label('БОРТОВОЙ ЖУРНАЛ', 46, 14, accent)}${label(title, 201, 54, ink)}
      ${label(caption, 280, 21, ink)}${label('0' + (i + 1) + '   /   03', 470, 14, accent)}
      </p:spTree></p:cSld></p:sld>`)
  }
  const pptx = join(root, 'Экспедиция.pptx')
  const parts = ['[Content_Types].xml', '_rels', 'ppt']
  if (process.platform === 'win32') {
    execFileSync('python.exe', ['-I', '-S', '-m', 'zipfile', '-c', pptx, ...parts], { cwd: dir })
  } else {
    execFileSync('zip', ['-q', '-r', pptx, ...parts], { cwd: dir })
  }
  return pptx
}

const tmp = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-slides-')))
let browser, page, server
const errors = []
try {
  const pptx = await makeDeck(tmp)
  const data = await readFile(pptx)
  const cli = join(tmp, 'mock.mjs')
  await writeFile(cli, `#!/usr/bin/env node
import { createInterface } from 'node:readline'
for await (const line of createInterface({ input: process.stdin })) {
  const { id } = JSON.parse(line)
  if (id !== undefined) console.log(JSON.stringify({ id, result: { data: [] } }))
}`, { mode: 0o700 })
  server = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: '0', CODEX_HOME: tmp, CANVAS_CODEX_BIN: cli,
      CANVAS_VAULT_DIR: join(tmp, 'legacy'), CANVAS_WORKSPACES_DIR: join(tmp, 'storage') },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const [line] = await once(createInterface({ input: server.stdout }), 'line', { signal: AbortSignal.timeout(6000) })
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/u)[0]
  const request = async (path, body, method = 'POST') => {
    const response = await fetch(base + '/api' + path, body && {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const result = await response.json()
    assert.ok(response.ok, path + ' ' + JSON.stringify(result))
    return result
  }
  const { workspace } = await request('/workspaces', { title: 'План полёта' })
  const scope = '/workspaces/' + workspace.id
  browser = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: { width: 1512, height: 940 } })
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
  const shot = async name => {
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') })
  }
  const cards = page.locator('.presentation-card')
  const viewer = page.locator('dialog.presentation-viewer')
  const preview = '.presentation-card .presentation-preview img'
  const full = 'dialog.presentation-viewer img.presentation-slide'
  const large = '.presentation-tab img.presentation-slide'
  const button = (parent, name) => parent.getByRole('button', { name, exact: true })
  const display = async (selector, number, index = 0) => {
    // Inspect actual decoded pixels. A changing page number or a blank image
    // must not satisfy the test while the first slide stays on screen.
    const expected = [[23, 24, 68], [255, 219, 184], [11, 67, 61]][number - 1]
    await page.waitForFunction(({ selector, index, expected, minWidth }) => {
      const img = document.querySelectorAll(selector)[index]
      if (!img?.complete || img.naturalWidth < minWidth || !img.getBoundingClientRect().width) return false
      const canvas = document.createElement('canvas')
      canvas.width = 240
      canvas.height = 135
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, 240, 135)
      const pixel = ctx.getImageData(3, 3, 1, 1).data
      if (!expected.every((color, i) => Math.abs(color - pixel[i]) < 12)) return false
      const title = ctx.getImageData(14, 50, 100, 19).data
      return title.some((value, i) => i % 4 === 1 && Math.abs(value - pixel[1]) > 75)
    }, { selector, index, expected, minWidth: selector === preview ? 320 : 1280 }, { timeout: 30000 })
  }

  await page.goto(base + '/?workspace=' + workspace.id)
  const picker = page.waitForEvent('filechooser')
  await button(page, 'Импортировать презентацию').click()
  await (await picker).setFiles(pptx)
  await display(preview, 1)
  const { nodes: [deck] } = await request(scope + '/board')
  assert.equal(deck.kind, 'file')
  assert.deepEqual(await readFile(join(workspace.root, deck.path)), data)
  assert.ok(await button(cards, 'Предыдущий слайд').isDisabled())
  await button(cards, 'Следующий слайд').click()
  await display(preview, 2)
  await button(cards, 'Предыдущий слайд').click()
  await display(preview, 1)
  await button(cards, 'На весь экран').click()
  await display(full, 1)
  const native = await page.evaluate(() => document.fullscreenEnabled || document.webkitFullscreenEnabled)
  if (native) {
    await page.waitForFunction(() => (document.fullscreenElement ?? document.webkitFullscreenElement)?.matches('.presentation-show'))
  }
  const box = await viewer.locator('.presentation-show').boundingBox()
  assert.deepEqual(box, { x: 0, y: 0, ...page.viewportSize() })
  await page.mouse.move(70, 72)
  await button(viewer, 'Лента слайдов').click()
  await page.waitForFunction(() => {
    const thumbs = [...document.querySelectorAll('.presentation-viewer .presentation-strip img')]
    return thumbs.length === 3 && thumbs.every(img => img.naturalWidth >= 320)
  })
  await shot('presentation-viewer')
  await button(viewer, 'Перейти к слайду 3').click()
  await display(full, 3)
  assert.ok(await button(viewer, 'Следующий слайд').isDisabled())
  await button(viewer, 'Лента слайдов').click()
  await page.keyboard.press('Home')
  await display(full, 1)
  await button(viewer, 'Следующий слайд').click()
  await display(full, 2)
  await button(viewer, 'Предыдущий слайд').click()
  await display(full, 1)
  for (const [key, number] of [['End', 3], ['ArrowLeft', 2], ['Home', 1], ['ArrowRight', 2]]) {
    await page.keyboard.press(key)
    await display(full, number)
  }
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'hidden' })
  if (native) await page.waitForFunction(() => !document.fullscreenElement && !document.webkitFullscreenElement)
  assert.equal(await cards.count(), 1)
  await display(preview, 2)

  // A file-backed card should survive reloading and work as a link target.
  const note = await request(scope + '/nodes/import', {
    name: 'План выступления.md', kind: 'markdown', x: deck.x - 420, y: deck.y, width: 306, height: 230,
    data: Buffer.from('# План выступления\n\n- Старт экспедиции\n- Встреча спутников\n- Посадка в океане').toString('base64'),
  })
  await request(scope + '/edges', { edges: [{ id: 'to-deck', source: note.id, target: deck.id, label: 'Доклад' }] }, 'PUT')
  assert.match(await readFile(join(workspace.root, note.path), 'utf8'), /\.pptx\)/)
  await page.reload()
  await cards.waitFor()
  await page.locator('.note-overview a').waitFor()
  await page.mouse.move(20, 800)
  await display(preview, 2)
  await shot('presentation-canvas')
  await cards.locator('.presentation-preview').dblclick()
  await viewer.waitFor()
  await page.keyboard.press('Home')
  await display(full, 1)
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'hidden' })

  const boardTab = page.getByRole('tab', { name: 'План полёта' })
  await page.locator('.note-overview a').click()
  await display(large, 1)
  await boardTab.click()
  await button(cards, 'Открыть в отдельной вкладке').click()
  const tab = page.locator('.presentation-tab')
  await display(large, 1)
  await button(tab, 'Следующий слайд').click()
  await display(large, 2)
  await page.keyboard.press('f')
  await display(full, 2)
  await page.reload()
  await display(full, 2)
  await button(viewer, 'Закрыть показ').click()
  await viewer.waitFor({ state: 'hidden' })
  await display(large, 2)
  await button(page, 'Разделить рабочую область').click()
  await page.locator('.workspace-divider').waitFor()
  await display(large, 2)
  await page.reload()
  await page.locator('.workspace-divider').waitFor()
  await tab.waitFor()
  await display(large, 2)
  await shot('presentation-split')
  await button(page, 'Объединить панели').click()
  await boardTab.click()
  await cards.waitFor()

  // Drag the original deck onto the board once more. Both copies must survive.
  await page.locator('.canvas-panel').evaluate((panel, bytes) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([Uint8Array.from(bytes)], 'Экспедиция.pptx', {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    }))
    const { x, y } = panel.getBoundingClientRect()
    panel.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX: x + 70, clientY: y + 40 }))
  }, [...data])
  await cards.nth(1).waitFor()
  await display(preview, 1, 1)
  const decks = (await request(scope + '/board')).nodes.filter(node => node.kind === 'file')
  assert.equal(decks.length, 2)
  assert.notEqual(decks[0].path, decks[1].path)
  for (const node of decks) assert.deepEqual(await readFile(join(workspace.root, node.path)), data)
  assert.deepEqual(errors, [])
  console.log('PowerPoint import, slide pixels, fullscreen controls, keyboard navigation, Markdown link, split panes, reload and drop passed in ' + browser.browserType().name())
} catch (error) {
  console.error(errors)
  if (page) {
    await page.screenshot({ path: join(tmpdir(), 'orbiwise-presentation-failure.png') }).catch(() => {})
    console.error(await page.locator('body').innerText().catch(() => ''))
  }
  throw error
} finally {
  await browser?.close()
  server?.kill()
  await rm(tmp, { recursive: true, force: true })
}
