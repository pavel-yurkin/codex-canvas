import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { blankWorkbook, editAndReadWorkbook, editWorkbook, readWorkbook } from './xlsx.js'

const edit = (row, col, value, sheet = 0) => ({ sheet, row, col, value })
const redPixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4yMAARAAIgAHj6JENKwAAAABJRU5ErkJggg=='
const greenPixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGNg+MUARAAG3QH1LFN0AQAAAABJRU5ErkJggg=='
const picture = (row, col, image = redPixel) => ({ ...edit(row, col, ''), image })

function excelImageCells(bytes) {
  const python = process.platform === 'win32' ? 'python.exe' : 'python3'
  return JSON.parse(execFileSync(python, ['-I', '-S', '-c', [
    'import base64, io, json, posixpath, sys, zipfile',
    'from xml.etree import ElementTree as ET',
    'archive = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))',
    'xml = lambda path: ET.fromstring(archive.read(path))',
    'relations = {part.get("Type").rsplit("/",1)[-1]: "xl/" + part.get("Target") for part in xml("xl/_rels/workbook.xml.rels")}',
    'meta = xml(relations["sheetMetadata"])',
    'rich = "http://schemas.microsoft.com/office/spreadsheetml/2017/richdata"',
    'doc = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
    'assert xml(relations["rdRichValueTypes"]).tag.endswith("}rvTypesInfo")',
    'types = meta.find("{*}metadataTypes")',
    'value_metadata = meta.find("{*}valueMetadata")',
    'structures = xml(relations["rdRichValueStructure"])',
    'values = xml(relations["rdRichValue"])',
    'links = xml(relations["richValueRel"])',
    'link_dir, link_name = posixpath.split(relations["richValueRel"])',
    'targets = {node.get("Id"): node.get("Target") for node in xml(f"{link_dir}/_rels/{link_name}.rels")}',
    'result = {}',
    'for cell in xml(relations["worksheet"]).iterfind(".//{*}c[@vm]"):',
    '    assert cell.get("t") == "e" and cell.findtext("{*}v") == "#VALUE!"',
    '    record = value_metadata[int(cell.get("vm")) - 1][0]',
    '    assert types[int(record.get("t")) - 1].get("name") == "XLRICHVALUE"',
    '    future = meta.find("{*}futureMetadata[@name=\'XLRICHVALUE\']")',
    '    ref = future[int(record.get("v"))].find(".//{" + rich + "}rvb")',
    '    value = values[int(ref.get("i"))]',
    '    shape = structures[int(value.get("s"))]',
    '    assert shape.get("t") == "_localImage" and shape[0].get("n") == "_rvRel:LocalImageIdentifier"',
    '    rel_id = links[int(value[0].text)].get("{" + doc + "}id")',
    '    image_path = posixpath.normpath(posixpath.join(link_dir, targets[rel_id]))',
    '    assert image_path.startswith("xl/media/")',
    '    result[cell.get("r")] = base64.b64encode(archive.read(image_path)).decode("ascii")',
    'assert not any(path.startswith("xl/drawings/") for path in archive.namelist())',
    'print(json.dumps(result))',
  ].join('\n')], { input: bytes }))
}

test('XLSX pictures use Excel cell metadata and survive save, reopen, replacement and clear', async () => {
  const first = await editAndReadWorkbook(await blankWorkbook(), [
    edit(0, 0, '10'), edit(1, 0, '=A1+1'), picture(2, 1), picture(4, 2),
  ])
  assert.deepEqual(first.result.sheets[0].images, [[2, 1, redPixel], [4, 2, redPixel]])
  assert.deepEqual(first.result.sheets[0].cells, [[0, 0, 10], [1, 0, '=A1+1', '=A1+1']])
  assert.deepEqual(excelImageCells(first.updated), { B3: redPixel.split(',')[1], C5: redPixel.split(',')[1] })
  assert.equal((await readWorkbook(first.updated, { preview: true })).sheets[0].images, undefined)

  const second = await editAndReadWorkbook(first.updated, [edit(2, 1, 'replaced'), picture(4, 2, greenPixel), picture(8, 3)])
  assert.deepEqual(second.result.sheets[0].images, [[4, 2, greenPixel], [8, 3, redPixel]])
  assert.deepEqual(excelImageCells(second.updated), { C5: greenPixel.split(',')[1], D9: redPixel.split(',')[1] })
  const cleared = await editWorkbook(second.updated, [edit(4, 2, '')])
  assert.deepEqual((await readWorkbook(cleared)).sheets[0].images, [[8, 3, redPixel]])
  assert.deepEqual(excelImageCells(cleared), { D9: redPixel.split(',')[1] })
  await assert.rejects(editWorkbook(cleared, [picture(0, 1, 'data:image/svg+xml;base64,YQ==')]), { status: 400 })
  await assert.rejects(editWorkbook(cleared, [picture(0, 1, 'data:image/png;base64,YQ==')]), { status: 400 })
  await assert.rejects(editWorkbook(cleared, [{ ...picture(0, 1), value: 'also text' }]), { status: 400 })
})

test('Named XLSX edits preserve formulas and Excel cell images and reject stale versions', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'orbiwise-xlsx-edit-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const name = 'Книга с картинкой.xlsx'
  const patch = 'Правки.json'
  const original = await editWorkbook(await blankWorkbook(), [edit(0, 0, '10'), edit(1, 0, '=A1+1'), picture(2, 1)])
  await writeFile(join(folder, name), original)
  await writeFile(join(folder, patch), '\uFEFF' + JSON.stringify([edit(0, 0, '37'), edit(0, 1, 'Готово')]))

  const python = process.platform === 'win32' ? 'python.exe' : 'python3'
  const worker = fileURLToPath(new URL('./xlsx-worker.py', import.meta.url))
  const run = (...args) => JSON.parse(execFileSync(python, ['-I', '-S', '-B', '-X', 'utf8', worker, ...args], {
    cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }))
  const before = run('inspect', name)
  assert.deepEqual(before.sheets[0].imageCells, [[2, 1]])
  assert.equal(before.sheets[0].images, undefined)
  const after = run('apply', name, before.version, patch)
  assert.notEqual(after.version, before.version)
  const inspected = run('inspect', name)
  assert.equal(inspected.version, after.version)
  assert.deepEqual(inspected.sheets[0].cells, [[0, 0, 37], [0, 1, 'Готово'], [1, 0, '=A1+1', '=A1+1']])
  const edited = await readFile(join(folder, name))
  assert.deepEqual(excelImageCells(edited), { B3: redPixel.split(',')[1] })
  assert.throws(() => run('apply', name, before.version, patch), error => JSON.parse(error.stderr).status === 409)
  assert.deepEqual(await readFile(join(folder, name)), edited)
  assert.deepEqual((await readdir(folder)).sort(), [name, patch])
})

test('XLSX sparse edits distinguish numbers, formula text, booleans, Unicode and literal identifiers', async () => {
  const blank = await blankWorkbook()
  const changed = await editWorkbook(blank, [
    edit(3, 26, '  Привет & <ёж> 😃\r\nстрока 2  '), edit(3, 0, '00042'), edit(3, 1, '-1.25e2'),
    edit(0, 0, 'true'), edit(0, 1, "'=A1"), edit(1, 0, '=SUM(B4:B5)'), edit(2, 0, '1234567890123456789'),
    edit(2, 1, '_x003A_'), edit(1048575, 16383, 'Конец'),
  ])
  const { sheets: [sheet] } = await readWorkbook(changed)
  assert.equal(sheet.rows, 1048576)
  assert.equal(sheet.cols, 16384)
  assert.deepEqual(sheet.cells, [
    [0, 0, true], [0, 1, '=A1'], [1, 0, '=SUM(B4:B5)', '=SUM(B4:B5)'],
    [2, 0, '1234567890123456789'], [2, 1, '_x003A_'], [3, 0, '00042'], [3, 1, -125],
    [3, 26, '  Привет & <ёж> 😃\nстрока 2  '], [1048575, 16383, 'Конец'],
  ])
  const cleared = await editWorkbook(changed, [edit(1048575, 16383, ''), edit(3, 26, ''), edit(1, 0, 'false')])
  const result = await readWorkbook(cleared)
  assert.deepEqual(result.sheets[0].cells[2], [1, 0, false])
  assert.equal(result.sheets[0].cols, 2)
  assert.equal(result.sheets[0].rows, 4)
  assert.deepEqual((await readWorkbook(blank)).sheets[0].cells, [])
})

// Build the OOXML fixture by hand using only the standard ZIP library.
// Its first sheet is prefixed, the second is in a default XML namespace.
function fixture(bytes, transform) {
  const python = process.platform === 'win32' ? 'python.exe' : 'python3'
  return execFileSync(python, ['-I', '-S', '-c', [
    'import io,sys,zipfile',
    'z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))',
    'files = {name:z.read(name).decode() for name in z.namelist()}',
    'one = "xl/worksheets/sheet1.xml"',
    'book = "xl/workbook.xml"',
    'rels = "xl/_rels/workbook.xml.rels"',
    transform,
    'out=io.BytesIO()',
    'with zipfile.ZipFile(out,"w",compression=zipfile.ZIP_DEFLATED) as target:',
    '    for name,value in files.items(): target.writestr(name,value)',
    'sys.stdout.buffer.write(out.getvalue())',
  ].join('\n')], { input: bytes })
}

test('XLSX keeps other sheets, namespace declarations, styles, cached formulas, rich text and unrelated parts', async () => {
  const source = fixture(await blankWorkbook(), [
    'files[book] = files[book].replace("</sheets>", \'<sheet name="Итого" sheetId="2" r:id="rId2"/></sheets>\')',
    'files[rels] = files[rels].replace("</Relationships>", """',
    '<Relationship Id="rId2" Type="r/worksheet" Target="/xl/worksheets/sheet2.xml"/>',
    '<Relationship Id="rId3" Type="r/sharedStrings" Target="sharedStrings.xml"/>',
    '<Relationship Id="rId4" Type="r/styles" Target="styles.xml"/>',
    '<Relationship Id="rId5" Type="r/calcChain" Target="calcChain.xml"/></Relationships>""")',
    'files["xl/worksheets/sheet2.xml"] = files[one].replace("<sheetData/>", \'<sheetData><row r="1"><c r="A1"><v>12</v></c></row></sheetData>\')',
    'files["xl/styles.xml"] = \'<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>\'',
    'files["xl/calcChain.xml"] = "<calcChain/>"',
    'files["xl/sharedStrings.xml"] = "<sst><si><r><t>Де</t></r><r><t>нь</t></r></si></sst>"',
    'files["xl/media/image1.png"] = "untouched"',
    'files[one] = """<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:extra="urn:extra">',
    '<x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="B1" s="1"><x:v>46023</x:v></x:c>',
    '<x:c r="C1"><x:f>SUM(1,2)</x:f><x:v>3</x:v></x:c></x:row></x:sheetData></x:worksheet>"""',
  ].join('\n'))
  const initial = await readWorkbook(source)
  assert.deepEqual(initial.sheets[0].cells, [[0, 0, 'День'], [0, 1, '2026-01-01'], [0, 2, 3, '=SUM(1,2)']])
  assert.equal(initial.sheets[1].name, 'Итого')
  assert.deepEqual(initial.sheets[1].cells, [[0, 0, 12]])
  const changed = await editWorkbook(source, [edit(0, 1, '46024'), edit(1, 1, 'Строка'), edit(0, 0, '20', 1)])
  const result = await readWorkbook(changed)
  assert.deepEqual(result.sheets[0].cells, [[0, 0, 'День'], [0, 1, '2026-01-02'], [0, 2, 3, '=SUM(1,2)'], [1, 1, 'Строка']])
  assert.deepEqual(result.sheets[1].cells, [[0, 0, 20]])
  fixture(changed, [
    'assert files["xl/media/image1.png"] == "untouched"',
    'assert "xmlns:extra" in files[one]',
    'assert "forceFullCalc" in files[book]',
    'assert "xl/calcChain.xml" not in files',
    'assert "calcChain" not in files[rels]',
  ].join('\n'))
})

test('Staged saves still validate the final workbook against the populated cell limit', async () => {
  const source = fixture(await blankWorkbook(), [
    'row = "<row>" + "<c><v>1</v></c>" * 100 + "</row>"',
    'files[one] = files[one].replace("<sheetData/>", "<sheetData>" + row * 1000 + "</sheetData>")',
  ].join('\n'))
  await assert.rejects(editAndReadWorkbook(source, [edit(1000, 0, 'overflow')]), { status: 413 })
})

test('XLSX rejects unsupported edits, invalid coordinates, encrypted, oversized and non-workbook input', async () => {
  const bytes = await blankWorkbook()
  const cell = edit(0, 1, 'text')
  for (const change of [edit(0, 0, 'a', 1), edit(1048576, 0, 'a'), edit(0, 16384, 'a'), edit(0, 0, '\u0001'),
    edit(0, 0, 'X'.repeat(32768)), edit(0, 0, 123)]) {
    await assert.rejects(editWorkbook(bytes, [change]), { status: 400 })
  }
  await assert.rejects(editWorkbook(bytes, Array(5001).fill(cell)), { status: 400 })
  await assert.rejects(readWorkbook(Buffer.from('not an xlsx')), { status: 422 })
  const large = Buffer.from(bytes)
  large.writeUInt32LE(129 * 1024 * 1024, large.indexOf('PK\x01\x02') + 24)
  await assert.rejects(readWorkbook(large), { status: 413 })
  const encrypted = Buffer.from(bytes)
  encrypted[encrypted.indexOf('PK\x01\x02') + 8] |= 1
  await assert.rejects(readWorkbook(encrypted), { status: 422 })
  const doctype = fixture(bytes, 'files[one] = "<!DOCTYPE worksheet>" + files[one]')
  await assert.rejects(readWorkbook(doctype), { status: 422 })
  for (const markup of ['<sheetProtection sheet="1"/>', '<mergeCells><mergeCell ref="A1:B1"/></mergeCells>']) {
    const source = fixture(bytes, 'files[one] = files[one].replace("</worksheet>", ' + JSON.stringify(markup + '</worksheet>') + ')')
    await assert.rejects(editWorkbook(source, [cell]), { status: 422 })
  }
})
