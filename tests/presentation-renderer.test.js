import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, realpath, rm, truncate, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createPresentationRenderer } from '../server/presentation-renderer.js'
import { maxPresentationBytes } from '../src/presentations.js'
import { tryFileSymlink } from './fs-fixtures.js'

async function setup(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'orbiwise-render-test-')))
  const renderer = createPresentationRenderer()
  t.after(async () => {
    await renderer.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, renderer, file: join(root, 'Два слайда.PDF') }
}

// A complete two-page PDF with different fill colors and a 2:1 aspect ratio.
function pdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] /MediaBox [0 0 640 320] /Resources << >> >>',
    '<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>',
    ...['1 0 0', '0 0 1'].map(color => {
      const stream = color + ' rg 0 0 640 320 re f\n'
      return '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream'
    }),
  ]
  let data = '%PDF-1.4\n'
  const offsets = ['0000000000 65535 f ']
  for (const body of objects) {
    const offset = data.length
    data += offsets.length + ' 0 obj\n' + body + '\nendobj\n'
    offsets.push(String(offset).padStart(10, '0') + ' 00000 n ')
  }
  const position = data.length
  data += 'xref\n0 7\n' + offsets.join('\n') + '\ntrailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' + position + '\n%%EOF\n'
  return data
}

test('Presentation renderer rejects non-decks, missing files, symlinks, invalid content and oversized files', async t => {
  const { root, renderer, file } = await setup(t)
  await assert.rejects(renderer.describe(join(root, 'notes.txt')), { status: 415 })
  await assert.rejects(renderer.describe(file), { status: 404 })
  await writeFile(file, 'invalid PDF')
  await assert.rejects(renderer.describe(file), { status: 415 })
  const link = join(root, 'link.pdf')
  if (tryFileSymlink(t, file, link)) {
    await assert.rejects(renderer.describe(link), { status: 422 })
  }
  await truncate(file, maxPresentationBytes + 1)
  await assert.rejects(renderer.describe(file), { status: 413 })
  for (const page of [0, -1, 0.1, '1', NaN]) await assert.rejects(renderer.slide(file, 'v1', page), { status: 400 })
})

const dirs = [...(process.env.PATH ?? '').split(delimiter), '/Applications/LibreOffice.app/Contents/MacOS',
  '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/bin/override')]
if (process.platform === 'win32') {
  for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
    dirs.push(join(root, 'LibreOffice', 'program'))
  }
}
const binary = name => dirs.map(dir => join(dir, name)).find(path => existsSync(path))
const poppler = process.platform === 'win32' ? binary('pdfinfo.exe') && binary('pdftoppm.exe')
  : binary('pdfinfo') && binary('pdftoppm')
const office = binary(process.platform === 'win32' ? 'soffice.com' : 'soffice')

test('Poppler renders one page at a time, shares requests, and invalidates on file changes', {
  skip: !poppler && 'Poppler is not installed',
}, async t => {
  const { file, renderer } = await setup(t)
  const original = pdf()
  await writeFile(file, original)
  const { version, count } = await renderer.describe(file)
  assert.equal(count, 2)
  assert.match(version, /^[a-f0-9]{32}$/)
  await assert.rejects(renderer.slide(file, version, 3), { status: 404 })
  const preview = () => renderer.slide(file, version, 1, true)
  const [a, b, second, full] = await Promise.all([
    preview(), preview(), renderer.slide(file, version, 2, true), renderer.slide(file, version, 1),
  ])
  assert.equal(a, b)
  assert.equal(a, await preview())
  assert.notDeepEqual(a, second)
  assert.equal(a.readUInt32BE(), 0x89504e47)
  assert.equal(a.readUInt32BE(16), 640)
  assert.equal(a.readUInt32BE(20), 320)
  assert.equal(full.readUInt32BE(16), 1920)
  assert.equal(full.readUInt32BE(20), 960)
  assert.equal(await readFile(file, 'utf8'), original)
  await writeFile(file, original + '\n')
  await assert.rejects(preview(), { status: 409 })
  assert.notEqual((await renderer.describe(file)).version, version)
  await renderer.close()
  await assert.rejects(renderer.describe(file), { status: 503 })
})

test('PowerPoint conversion uses a separate copy and keeps slide order', {
  skip: !(office && poppler) && 'LibreOffice or Poppler is not installed',
}, async t => {
  const { root, renderer } = await setup(t)
  const file = join(root, 'deck.pptx')
  await writeFile(join(root, 'deck.fodp'), `<?xml version="1.0" encoding="UTF-8"?>
    <office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
      xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
      xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
      xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
      office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.presentation">
      <office:body><office:presentation>
        <draw:page draw:name="A"><draw:frame svg:x="1cm" svg:y="1cm" svg:width="18cm" svg:height="8cm">
          <draw:text-box><text:p>Slide A</text:p></draw:text-box></draw:frame></draw:page>
        <draw:page draw:name="B"/>
      </office:presentation></office:body>
    </office:document>`)
  execFileSync(office, ['-env:UserInstallation=' + pathToFileURL(join(root, 'test-profile')),
    '--headless', '--convert-to', 'pptx', 'deck.fodp'], { cwd: root, timeout: 45_000, stdio: 'pipe' })
  const data = await readFile(file)
  const { version, count } = await renderer.describe(file)
  assert.equal(count, 2)
  const a = await renderer.slide(file, version, 1, true)
  const b = await renderer.slide(file, version, 2, true)
  assert.notDeepEqual(a, b)
  assert.deepEqual(await readFile(file), data)
  assert.equal(existsSync(join(root, 'deck.pdf')), false)
})
