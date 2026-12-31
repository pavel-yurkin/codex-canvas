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
const fill = (row, col, color, sheet = 0) => ({ sheet, row, col, fill: color })
const height = (row, pixels, sheet = 0) => ({ sheet, row, height: pixels })
const width = (col, pixels, sheet = 0) => ({ sheet, col, width: pixels })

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

test('XLSX saves sparse fills on empty, formula and image cells independently of their contents', async () => {
  const first = await editWorkbook(await blankWorkbook(), [edit(0, 0, '=1+2'), picture(1, 0)])
  const { updated, result } = await editAndReadWorkbook(first, [
    fill(0, 0, '#ffCC00'), fill(1, 0, '#33AA77'), fill(2, 0, '#33aa77'),
    { ...edit(2, 1, '10'), fill: '#BB88DD' }, fill(2, 1, '#33AA77'), fill(9, 8, '#225588'),
  ])
  const expected = [[0, 0, '#FFCC00'], [1, 0, '#33AA77'], [2, 0, '#33AA77'], [2, 1, '#33AA77'], [9, 8, '#225588']]
  assert.deepEqual(result.sheets[0].fills, expected)
  assert.deepEqual(result.sheets[0].cells, [[0, 0, '=1+2', '=1+2'], [2, 1, 10]])
  assert.equal(result.sheets[0].rows, 10)
  assert.equal(result.sheets[0].cols, 9)
  assert.deepEqual((await readWorkbook(updated, { preview: true })).sheets[0].fills, expected.slice(0, 4))
  assert.deepEqual(excelImageCells(updated), { A2: redPixel.split(',')[1] })
  const recolored = await editWorkbook(updated, [edit(2, 1, '20'), fill(1, 0, null), fill(9, 8, null)])
  const { sheets: [sheet] } = await readWorkbook(recolored)
  assert.deepEqual(sheet.fills, [expected[0], expected[2], expected[3]])
  assert.deepEqual(sheet.cells, [[0, 0, '=1+2', '=1+2'], [2, 1, 20]])
  assert.deepEqual(sheet.images, [[1, 0, redPixel]])
  assert.deepEqual([sheet.rows, sheet.cols], [3, 2])
})

test('XLSX saves row heights and column widths sparsely alongside cell edits, images and formulas', async () => {
  const first = await editWorkbook(await blankWorkbook(), [edit(0, 0, '10'), edit(1, 0, '=A1+1'), picture(2, 1)])
  const { updated, result } = await editAndReadWorkbook(first, [
    height(0, 37), height(1048575, 545), width(0, 145), width(16383, 1785),
    height(0, 49), width(0, 146), edit(0, 0, '12'),
  ])
  const [sheet] = result.sheets
  assert.deepEqual(sheet.rowHeights, [[0, 49], [1048575, 545]])
  assert.deepEqual(sheet.columnWidths, [[0, 1, 146], [16383, 16384, 1785]])
  assert.deepEqual(sheet.cells, [[0, 0, 12], [1, 0, '=A1+1', '=A1+1']])
  assert.deepEqual(sheet.images, [[2, 1, redPixel]])
  assert.deepEqual([sheet.rows, sheet.cols], [3, 2])
  assert.deepEqual(excelImageCells(updated), { B3: redPixel.split(',')[1] })
  const preview = (await readWorkbook(updated, { preview: true })).sheets[0]
  assert.equal(preview.rowHeights, undefined)
  assert.equal(preview.columnWidths, undefined)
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

test('XLSX uses the XML default for the workbook type unless the workbook has an override', async () => {
  const seeded = await editWorkbook(await blankWorkbook(), [edit(0, 0, '10'), edit(8, 0, '=A1+1')])
  const source = fixture(seeded, [
    'from xml.etree import ElementTree as ET',
    'ET.register_namespace("", "http://schemas.openxmlformats.org/package/2006/content-types")',
    'name = "[Content_Types].xml"',
    'types = ET.fromstring(files[name])',
    'override = types.find("{*}Override[@PartName=\'/xl/workbook.xml\']")',
    'types.find("{*}Default[@Extension=\'xml\']").set("ContentType", override.get("ContentType"))',
    'types.remove(override)',
    'files[name] = ET.tostring(types, encoding="unicode")',
    'files["_rels/.rels"] = files["_rels/.rels"].replace(\'Target="xl/workbook.xml"\', \'Target="/xl/workbook.xml"\')',
  ].join('\n'))
  assert.deepEqual((await readWorkbook(source, { preview: true })).sheets[0].cells, [[0, 0, 10]])
  assert.deepEqual((await readWorkbook(source)).sheets[0].cells, [[0, 0, 10], [8, 0, '=A1+1', '=A1+1']])
  const { updated } = await editAndReadWorkbook(source, [edit(0, 0, '12')])
  assert.deepEqual((await readWorkbook(updated)).sheets[0].cells, [[0, 0, 12], [8, 0, '=A1+1', '=A1+1']])

  const overridden = fixture(source, [
    'name = "[Content_Types].xml"',
    'override = \'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml" />\'',
    'files[name] = files[name].replace("</Types>", override + "</Types>")',
  ].join('\n'))
  await assert.rejects(readWorkbook(overridden), { status: 415 })
})

test('XLSX reads imported dimensions and resizes sections of existing column spans without changing their other attributes', async () => {
  const source = fixture(await blankWorkbook(), [
    'files["xl/calcChain.xml"] = "<calcChain/>"',
    'files[rels] = files[rels].replace("</Relationships>", \'<Relationship Id="rId2" Type="r/calcChain" Target="calcChain.xml"/></Relationships>\')',
    'files[one] = """<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<x:dimension ref="B2"/><x:sheetFormatPr defaultRowHeight="15"/>',
    '<x:cols><x:col min="2" max="6" width="8.7109375" style="1" hidden="1" outlineLevel="2" bestFit="1"/></x:cols>',
    '<x:cols><x:col min="9" max="12" width="10" collapsed="1" customWidth="1"/></x:cols>',
    '<x:sheetData><x:row r="2" ht="30" hidden="1" collapsed="1" outlineLevel="1" customFormat="1" s="1" spans="2:2">',
    '<x:c r="B2"><x:f>1+2</x:f><x:v>3</x:v></x:c></x:row></x:sheetData></x:worksheet>"""',
  ].join('\n'))
  const [initial] = (await readWorkbook(source)).sheets
  assert.deepEqual(initial.rowHeights, [[1, 40]])
  assert.deepEqual(initial.columnWidths, [[1, 6, 61], [8, 12, 70]])
  const { updated, result: { sheets: [sheet] } } = await editAndReadWorkbook(source, [
    height(1, 53), height(3, 1), width(0, 1), width(3, 137), width(7, 91),
  ])
  assert.deepEqual(sheet.rowHeights, [[1, 53], [3, 1]])
  assert.deepEqual(sheet.columnWidths, [[0, 1, 1], [1, 3, 61], [3, 4, 137], [4, 6, 61], [7, 8, 91], [8, 12, 70]])
  assert.deepEqual(sheet.cells, initial.cells)
  fixture(updated, [
    'from xml.etree import ElementTree as ET',
    'tree = ET.fromstring(files[one])',
    'assert [node.tag.split("}")[-1] for node in tree] == ["dimension", "sheetFormatPr", "cols", "cols", "sheetData"]',
    'assert tree.find("{*}dimension").get("ref") == "B2"',
    'groups = tree.findall("{*}cols")',
    'assert [[(col.get("min"), col.get("max")) for col in group] for group in groups] == [[("1","1"), ("2","3"), ("4","4"), ("5","6")], [("8","8"), ("9","12")]]',
    'for col in groups[0][1:]: assert col.get("style") == "1" and col.get("hidden") == "1" and col.get("outlineLevel") == "2"',
    'assert groups[0][1].get("bestFit") == groups[0][3].get("bestFit") == "1"',
    'assert groups[0][2].get("bestFit") is None and groups[0][2].get("customWidth") == "1"',
    'assert groups[1][1].get("collapsed") == "1"',
    'rows = tree.find("{*}sheetData")',
    'assert rows[0].attrib == dict(r="2", ht="39.75", hidden="1", collapsed="1", outlineLevel="1", customFormat="1", s="1", spans="2:2", customHeight="1")',
    'assert rows[1].attrib == dict(r="4", ht="0.75", customHeight="1")',
    'assert files["xl/calcChain.xml"] == "<calcChain/>" and "forceFullCalc" not in files[book]',
  ].join('\n'))
})

test('XLSX rejects invalid axis edits and applies worksheet protection to resizing', async () => {
  const blank = await blankWorkbook()
  for (const change of [height(0, 0), height(0, 546), height(1048576, 40), height(0, '40'), height(1, 40, 1),
    width(0, -1), width(0, 1786), width(16384, 100), width(0, 12.5), width(0, true),
    { ...height(1, 40), col: 2, value: 'cell' }, { ...height(1, 40), width: 100 }]) {
    await assert.rejects(editWorkbook(blank, [change]), { status: 400 })
  }
  const protectedSheet = fixture(blank, 'files[one] = files[one].replace("</worksheet>", \'<sheetProtection sheet="1"/></worksheet>\')')
  await assert.rejects(editWorkbook(protectedSheet, [height(0, 50)]), { status: 422 })
  await assert.rejects(editWorkbook(protectedSheet, [width(0, 100)]), { status: 422 })
})

test('Imported XLSX fills resolve solid colors and changing them preserves the original style and formulas', async () => {
  const source = fixture(await blankWorkbook(), [
    'files[rels] = files[rels].replace("</Relationships>", """',
    '<Relationship Id="rId2" Type="r/styles" Target="styles.xml"/>',
    '<Relationship Id="rId3" Type="r/theme" Target="theme/theme1.xml"/>',
    '<Relationship Id="rId4" Type="r/calcChain" Target="calcChain.xml"/></Relationships>""")',
    'files["xl/styles.xml"] = """<x:styleSheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<x:fills count="4"><x:fill><x:patternFill patternType="none"/></x:fill>',
    '<x:fill><x:patternFill patternType="solid"><x:fgColor rgb="FFAABBCC"/></x:patternFill></x:fill>',
    '<x:fill><x:patternFill patternType="solid"><x:fgColor indexed="3"/></x:patternFill></x:fill>',
    '<x:fill><x:patternFill patternType="solid"><x:fgColor theme="4" tint="0.5"/></x:patternFill></x:fill></x:fills>',
    '<x:cellXfs count="4"><x:xf fillId="0"/><x:xf numFmtId="14" fontId="1" borderId="1" fillId="1" xfId="0" applyAlignment="1">',
    '<x:alignment horizontal="right"/></x:xf><x:xf fillId="2"/><x:xf fillId="3"/></x:cellXfs></x:styleSheet>"""',
    'files["xl/theme/theme1.xml"] = """<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">',
    '<a:themeElements><a:clrScheme><a:accent1><a:srgbClr val="000000"/></a:accent1></a:clrScheme></a:themeElements></a:theme>"""',
    'files["xl/calcChain.xml"] = "<calcChain/>"',
    'files[one] = files[one].replace("<sheetData/>", """<cols><col min="5" max="5" style="1"/></cols>',
    '<sheetData><row r="1"><c r="A1" s="1"><v>46023</v></c><c r="B1" s="2"><f t="array" ref="B1:B2">SUM(1,2)</f><v>3</v></c>',
    '<c r="C1" s="3"/></row></sheetData>""")',
  ].join('\n'))
  assert.deepEqual((await readWorkbook(source)).sheets[0].fills, [[0, 0, '#AABBCC'], [0, 1, '#00FF00'], [0, 2, '#808080']])
  const changed = await editWorkbook(source, [fill(0, 0, '#335577'), fill(0, 1, null), fill(0, 4, '#335577')])
  const { sheets: [sheet] } = await readWorkbook(changed)
  assert.deepEqual(sheet.fills, [[0, 0, '#335577'], [0, 2, '#808080'], [0, 4, '#335577']])
  assert.deepEqual(sheet.cells, [[0, 0, '2026-01-01'], [0, 1, 3, '=SUM(1,2)']])
  fixture(changed, [
    'from xml.etree import ElementTree as ET',
    'styles = ET.fromstring(files["xl/styles.xml"])',
    'formats = styles.find("{*}cellXfs")',
    'cells = {cell.get("r"): cell for cell in ET.fromstring(files[one]).iterfind(".//{*}c")}',
    'styled = formats[int(cells["A1"].get("s"))]',
    'assert cells["A1"].get("s") == cells["E1"].get("s")',
    'assert styled.get("fillId") == "4" and styled.get("applyFill") == "1"',
    'assert styled.get("fontId") == styled.get("borderId") == styled.get("applyAlignment") == "1"',
    'assert styled.get("xfId") == "0" and styled.get("numFmtId") == "14"',
    'assert styled.find("{*}alignment").get("horizontal") == "right"',
    'assert cells["B1"].find("{*}f").get("ref") == "B1:B2"',
    'assert files["xl/calcChain.xml"] == "<calcChain/>"',
  ].join('\n'))
})

test('XLSX reads worksheet gridline preference and sparse cell appearance in previews and the editor', async () => {
  const source = fixture(await blankWorkbook(), [
    'files[rels] = files[rels].replace("</Relationships>", \'<Relationship Id="rId2" Type="r/styles" Target="styles.xml"/></Relationships>\')',
    'files["xl/styles.xml"] = """<x:styleSheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<x:fonts><x:font><x:sz val="11"/><x:color rgb="FF223A4A"/></x:font>',
    '<x:font><x:b/><x:i val="true"/><x:sz val="14"/><x:color rgb="FF125B68"/></x:font></x:fonts>',
    '<x:borders><x:border/><x:border><x:bottom style="thin"><x:color rgb="FFA9C3CE"/></x:bottom></x:border></x:borders>',
    '<x:cellStyleXfs><x:xf fontId="0" borderId="0"><x:alignment horizontal="left" vertical="bottom"/></x:xf></x:cellStyleXfs>',
    '<x:cellXfs><x:xf/><x:xf fontId="1" borderId="1"><x:alignment horizontal="center" vertical="top" wrapText="1"/></x:xf>',
    '<x:xf fontId="1" borderId="1" xfId="0" applyFont="0" applyBorder="0" applyAlignment="0">',
    '<x:alignment horizontal="right" wrapText="1"/></x:xf></x:cellXfs></x:styleSheet>"""',
    'files[one] = files[one].replace("<sheetData/>", """<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>',
    '<sheetData><row r="1"><c r="A1" s="1"><v>1</v></c><c r="B1" s="1"/></row>',
    '<row r="9"><c r="A9" s="2"><v>2</v></c><c r="B9" s="2"/></row></sheetData>""")',
  ].join('\n'))
  const firstFormat = {
    color: '#125B68', bold: true, italic: true, fontSize: 18.67, horizontal: 'center', vertical: 'top',
    wrap: true, bottomBorder: '#A9C3CE',
  }
  const { sheets: [preview] } = await readWorkbook(source, { preview: true })
  assert.equal(preview.showGridLines, false)
  assert.deepEqual(preview.formatCells, [[0, 0, 1], [0, 1, 1]])
  assert.deepEqual(preview.cellFormats, { 1: firstFormat })

  const { sheets: [sheet] } = await readWorkbook(source)
  assert.equal(sheet.showGridLines, false)
  assert.deepEqual(sheet.formatCells, [[0, 0, 1], [0, 1, 1], [8, 0, 2]])
  assert.deepEqual(sheet.cellFormats, {
    1: firstFormat, 2: { color: '#223A4A', horizontal: 'left', vertical: 'bottom' },
  })
})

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
    edit(0, 0, 'X'.repeat(32768)), edit(0, 0, 123), fill(0, 0, 'red'), fill(0, 0, ''), fill(0, 0, true)]) {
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
