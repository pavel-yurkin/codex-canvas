"""One XLSX job over stdin/stdout. No filesystem extraction, links or formula execution."""
import datetime as dt
import io
import json
import math
import posixpath
import re
import sys
import zipfile
from bisect import bisect_left
from xml.etree import ElementTree as ET
from xml.parsers import expat

MIB = 1024 * 1024
MAX_ROWS, MAX_COLS = 1048576, 16384
CELL_REF = re.compile(r'\$?([A-Z]{1,3})\$?([1-9]\d{0,6})')
MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
DOC = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
INVALID = 'Не удалось прочитать XLSX. Проверь формат файла и защиту паролем.'
LARGE = 'Слишком большой объём данных в таблице.'
UNSAFE = 'Эту книгу нельзя безопасно изменить. Сохрани обычную копию XLSX в Excel.'
SPECIAL = 'Обнови ячейки с общей формулой, объединением или защитой в Excel.'


def fail(status=422, message=INVALID):
    print(json.dumps(dict(status=status, message=message)), file=sys.stderr)
    sys.exit(1)


def blank():
    files = {
        '[Content_Types].xml': f'''<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Default Extension="xml" ContentType="application/xml"/>
          <Override PartName="/xl/workbook.xml" ContentType="{TYPE}sheet.main+xml"/>
          <Override PartName="/xl/worksheets/sheet1.xml" ContentType="{TYPE}worksheet+xml"/>
        </Types>''',
        '_rels/.rels': f'''<Relationships xmlns="{PKG}">
          <Relationship Id="rId1" Type="{DOC}/officeDocument" Target="xl/workbook.xml"/>
        </Relationships>''',
        'xl/workbook.xml': f'''<workbook xmlns="{MAIN}" xmlns:r="{DOC}">
          <sheets><sheet name="Лист1" sheetId="1" r:id="rId1"/></sheets>
          <calcPr fullCalcOnLoad="1"/>
        </workbook>''',
        'xl/_rels/workbook.xml.rels': f'''<Relationships xmlns="{PKG}">
          <Relationship Id="rId1" Type="{DOC}/worksheet" Target="worksheets/sheet1.xml"/>
        </Relationships>''',
        'xl/worksheets/sheet1.xml': f'<worksheet xmlns="{MAIN}"><dimension ref="A1"/><sheetData/></worksheet>',
    }
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED) as package:
        for location, content in files.items():
            package.writestr(location, content)
    return out.getvalue()


def parse_xml(package, name):
    """Keep lexical prefixes, even namespaces used only by mc:Ignorable."""
    info = package.getinfo(name)
    if info.file_size > 32 * MIB:
        fail(413, LARGE)
    data = package.read(info)
    parser = expat.ParserCreate()
    tree = ET.TreeBuilder(insert_comments=True, insert_pis=True)
    count = depth = 0

    def start(tag, attrs):
        nonlocal count, depth
        count += 1
        depth += 1
        if depth > 80 or count > 600000 or len(attrs) > 256:
            fail(413, LARGE)
        tree.start(tag, attrs)

    def end(tag):
        nonlocal depth
        tree.end(tag)
        depth -= 1

    parser.StartDoctypeDeclHandler = lambda *_: fail()
    parser.StartElementHandler = start
    parser.EndElementHandler = end
    parser.CharacterDataHandler = tree.data
    parser.CommentHandler = tree.comment
    parser.ProcessingInstructionHandler = tree.pi
    parser.Parse(data, True)
    return tree.close()


def prefix(node):
    return node.tag.rpartition(':')[0] + ':' if ':' in node.tag else ''


def children(root, parent, child):
    # XPath would resolve lexical prefixes, even though we preserve them verbatim.
    p = prefix(root)
    for group in root.findall(p + parent):
        yield from group.findall(p + child)


def address(row, col):
    letters = ''
    col += 1
    while col:
        col, digit = divmod(col - 1, 26)
        letters = chr(65 + digit) + letters
    return letters + str(row + 1)


def coords(ref):
    match = CELL_REF.fullmatch(ref.upper())
    if not match:
        fail()
    col = 0
    for char in match[1]:
        col = col * 26 + ord(char) - 64
    row = int(match[2])
    if row > MAX_ROWS or col > MAX_COLS:
        fail()
    return row - 1, col - 1


def text(node):
    # Exclude phonetic guides. An empty shared string and a numeric zero differ.
    p = prefix(node)
    value = node.findtext(p + 't')
    if value is None:
        value = ''.join(run.findtext(p + 't', '') for run in node.findall(p + 'r'))
    if '_x' not in value:
        return value
    return re.sub(r'_x([0-9A-Fa-f]{4})_', lambda m: chr(int(m[1], 16)), value)


def date_formats(styles):
    known = {**dict.fromkeys([14, 15, 16, 17, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58], 'date'),
             **dict.fromkeys([18, 19, 20, 21, 32, 33, 45, 47], 'time'), 22: 'datetime'}
    for item in children(styles, 'numFmts', 'numFmt'):
        fmt = re.sub(r'"[^"]*"|\\.|\[[^\]]*\]', '', item.get('formatCode', '').split(';')[0]).lower()
        kind = ('date' if 'y' in fmt or 'd' in fmt else '') + ('time' if 'h' in fmt or 's' in fmt else '')
        if kind:
            known[int(item.get('numFmtId'))] = kind
    return {i: known.get(int(item.get('numFmtId', 0))) for i, item in enumerate(children(styles, 'cellXfs', 'xf'))}


def display_date(number, kind, epoch1904):
    if not epoch1904 and 60 <= number < 61:
        return number  # Fictitious 1900-02-29 in Excel's calendar.
    origin = dt.datetime(1904, 1, 1) if epoch1904 else dt.datetime(1899, 12, 31 if number < 60 else 30)
    try:
        stamp = origin + dt.timedelta(milliseconds=round(number * 86400000))
    except OverflowError:
        return number
    if kind == 'date' and stamp.time() == dt.time():
        return stamp.date().isoformat()
    if kind == 'time' and 0 <= number < 1:
        return stamp.time().isoformat()
    return stamp.isoformat(sep=' ')


def cell_value(cell, shared, formats, epoch1904):
    p = prefix(cell)
    kind = cell.get('t', 'n')
    raw = cell.findtext(p + 'v')
    formula = cell.findtext(p + 'f')
    if kind == 'inlineStr':
        value = text(cell.find(p + 'is')) if cell.find(p + 'is') is not None else ''
    elif raw is None or raw == '':
        value = None
    elif kind == 's':
        index = int(raw)
        if not 0 <= index < len(shared):
            fail()
        value = shared[index]
    elif kind == 'b':
        value = raw in ('1', 'true')
    elif kind == 'n':
        number = float(raw)
        if not math.isfinite(number):
            fail()
        style_index = cell.get('s')
        style = formats.get(int(style_index)) if style_index is not None else None
        value = display_date(number, style, epoch1904) if style else number
    else:
        value = raw
    if formula:
        formula = '=' + formula
        return [value if value is not None else formula, formula]
    return [] if value is None else [value]


def change_map(changes):
    if not isinstance(changes, list) or not 1 <= len(changes) <= 5000:
        fail(400, 'Выбери от 1 до 5000 ячеек для изменения.')
    grouped = {}
    for item in changes:
        if not isinstance(item, dict):
            fail(400, 'Проверь данные ячеек.')
        sheet, row, col, value = (item.get(key) for key in ('sheet', 'row', 'col', 'value'))
        if (any(type(n) is not int or n < 0 for n in (sheet, row, col))
                or row >= MAX_ROWS or col >= MAX_COLS or not isinstance(value, str)
                or len(value) > 32767 or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]', value)):
            fail(400, 'Проверь координаты ячейки и длину текста (до 32 767 символов).')
        grouped.setdefault(sheet, {})[(row, col)] = value.replace('\r\n', '\n').replace('\r', '\n')
    return grouped


def fill(cell, value):
    """Keep style and address. Treat pasted identifiers with leading zeroes as text."""
    p = prefix(cell)
    if cell.get('cm') or cell.get('vm') or any(c.tag not in (p + 'f', p + 'is', p + 'v') for c in cell):
        fail(422, SPECIAL)
    cell[:] = []
    cell.attrib.pop('t', None)
    if not value:
        return
    if value.startswith('='):
        if len(value) == 1 or len(value) > 8193:
            fail(400, 'Проверь формулу. Максимальная длина — 8192 символа.')
        ET.SubElement(cell, p + 'f').text = value[1:]
    elif value.upper() in ('TRUE', 'FALSE'):
        cell.set('t', 'b')
        ET.SubElement(cell, p + 'v').text = '1' if value.upper() == 'TRUE' else '0'
    elif (len(value) <= 24 and re.fullmatch(r'[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?', value, re.ASCII)
          and len(re.sub(r'\D', '', value.split('e')[0].split('E')[0])) <= 15 and math.isfinite(float(value))):
        ET.SubElement(cell, p + 'v').text = value
    else:
        cell.set('t', 'inlineStr')
        literal = value[1:] if value.startswith("'") else value
        literal = re.sub(r'_(?=x[0-9A-Fa-f]{4}_)', '_x005F_', literal)
        ET.SubElement(ET.SubElement(cell, p + 'is'), p + 't', {'xml:space': 'preserve'}).text = literal


def check_edits(root, updates):
    p = prefix(root)
    protection = root.find(p + 'sheetProtection')
    if protection is not None and protection.get('sheet', '1') not in ('false', '0'):
        fail(422, 'Лист защищён. Сними защиту в Excel или создай копию.')
    targets = sorted(updates)

    def check_range(ref, allow_corner):
        a, _, b = ref.partition(':')
        first, last = coords(a), coords(b or a)
        for i in range(bisect_left(targets, first), len(targets)):
            row, col = targets[i]
            if row > last[0]:
                break
            if first[1] <= col <= last[1] and not (allow_corner and targets[i] == first):
                fail(422, SPECIAL)

    for merge in children(root, 'mergeCells', 'mergeCell'):
        check_range(merge.get('ref'), True)
    for formula in root.iter(p + 'f'):
        if formula.get('ref') and formula.get('t', 'normal') != 'normal':
            check_range(formula.get('ref'), False)


def change_sheet(root, updates):
    check_edits(root, updates)
    p = prefix(root)
    data = root.find(p + 'sheetData')
    if data is None:
        fail()
    rows = {}
    wanted = {r for r, c in updates}
    number = -1
    for row in data.findall(p + 'row'):
        number = int(row.get('r', number + 2)) - 1
        if number in rows or number < 0 or number >= MAX_ROWS:
            fail()
        row.set('r', str(number + 1))
        rows[number] = row
    if len(rows) != len(data):
        fail(422, UNSAFE)
    dim = root.find(p + 'dimension')
    if dim is not None:
        a, _, b = dim.get('ref').partition(':')
        start, end = coords(a), coords(b or a)
        first = address(min(start[0], min(wanted)), min(start[1], min(c for r, c in updates)))
        last = address(max(end[0], max(wanted)), max(end[1], max(c for r, c in updates)))
        dim.set('ref', first if first == last else first + ':' + last)

    by_row = {}
    for (r, c), value in updates.items():
        by_row.setdefault(r, {})[c] = value
    for r, changes in by_row.items():
        row = rows.setdefault(r, ET.Element(p + 'row', r=str(r + 1)))
        row.attrib.pop('spans', None)
        existing = {}
        col = -1
        for cell in row.findall(p + 'c'):
            col = coords(cell.get('r'))[1] if cell.get('r') else col + 1
            if col in existing:
                fail()
            cell.set('r', address(r, col))
            existing[col] = cell
        for c, value in changes.items():
            cell = existing.setdefault(c, ET.Element(p + 'c', r=address(r, c)))
            formula = cell.find(p + 'f')
            if formula is not None and formula.get('t', 'normal') != 'normal':
                fail(422, SPECIAL)
            fill(cell, value)
        row[:] = [existing[c] for c in sorted(existing)] + [child for child in row if child.tag != p + 'c']
    data[:] = [rows[r] for r in sorted(rows)]


def sheet_values(root, shared, formats, epoch1904, preview, budget):
    p = prefix(root)
    data = root.find(p + 'sheetData')
    if data is None:
        fail()
    rows = cols = 0
    cells = []
    r = -1
    for row in data.findall(p + 'row'):
        r = int(row.get('r', r + 2)) - 1
        if not 0 <= r < MAX_ROWS:
            fail()
        c = -1
        for cell in row.findall(p + 'c'):
            if cell.get('r'):
                actual_row, c = coords(cell.get('r'))
                if actual_row != r:
                    fail()
            else:
                c += 1
                if c >= MAX_COLS:
                    fail()
            content = cell_value(cell, shared, formats, epoch1904)
            if not content:
                continue
            rows = max(rows, r + 1)
            cols = max(cols, c + 1)
            budget[0] -= 1
            if budget[0] < 0:
                fail(413, 'В книге больше 100 000 заполненных ячеек.')
            if preview and (r >= 8 or c >= 8):
                continue
            for value in content:
                if isinstance(value, str):
                    budget[1] -= len(value)
            if budget[1] < 0:
                fail(413, LARGE)
            cells.append([r, c, *content])
    return dict(rows=rows, cols=cols, cells=cells)


def xml_bytes(root):
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def write_changes(package, book, rels, types, changed):
    # Rebuild dependencies on open rather than leaving stale calcChain entries.
    p = prefix(book)
    calc = book.find(p + 'calcPr')
    if calc is None:
        calc = ET.Element(p + 'calcPr')
        before = ('oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr',
                  'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst')
        where = next((i for i, child in enumerate(book) if child.tag in [p + tag for tag in before]), len(book))
        book.insert(where, calc)
    calc.set('fullCalcOnLoad', '1')
    calc.set('forceFullCalc', '1')
    changed['xl/workbook.xml'] = xml_bytes(book)
    for rel in list(rels):
        if rel.get('Type', '').endswith('/calcChain'):
            rels.remove(rel)
            changed['xl/_rels/workbook.xml.rels'] = xml_bytes(rels)
    for part in list(types):
        if part.get('ContentType', '') == TYPE + 'calcChain+xml':
            types.remove(part)
            changed['[Content_Types].xml'] = xml_bytes(types)
    out = io.BytesIO()
    size = 0
    with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as writer:
        for name in package.namelist():
            if name == 'xl/calcChain.xml':
                continue
            content = changed[name] if name in changed else package.read(name)
            size += len(content)
            if size > 128 * MIB or (name in changed and len(content) > 32 * MIB):
                fail(413, LARGE)
            writer.writestr(name, content)
    if out.tell() > 32 * MIB:
        fail(413, 'Размер изменённой книги превышает 32 МБ.')
    return out.getvalue()


def process(package, edits, mode):
    names = set()
    size = 0
    for part in package.infolist():
        name = part.filename
        if (name in names or part.orig_filename != name or name.startswith('/') or '\\' in name
                or '..' in name.split('/') or part.flag_bits & 1
                or part.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
            fail()
        if name.lower().endswith('/vbaproject.bin') or (edits and name.lower().startswith('_xmlsignatures/')):
            fail(422, UNSAFE)
        size += part.file_size
        names.add(name)
        if size > 128 * MIB or len(names) > 4096:
            fail(413, LARGE)

    types = parse_xml(package, '[Content_Types].xml')
    if not any(node.get('PartName') == '/xl/workbook.xml' and node.get('ContentType') == TYPE + 'sheet.main+xml'
               for node in types):
        fail(415, 'Открой обычную книгу Excel в формате XLSX.')
    book = parse_xml(package, 'xl/workbook.xml')
    p = prefix(book)
    rels = parse_xml(package, 'xl/_rels/workbook.xml.rels')
    sheet_paths = {}
    formats = {}
    shared = []
    for rel in rels:
        if not rel.get('Type') or rel.get('TargetMode') == 'External':
            continue
        target = posixpath.normpath(posixpath.join('xl', rel.get('Target'))).lstrip('/')
        kind = rel.get('Type').split('/')[-1]
        if kind == 'worksheet':
            sheet_paths[rel.get('Id')] = target
        if kind == 'styles':
            formats = date_formats(parse_xml(package, target))
        if kind == 'sharedStrings':
            table = parse_xml(package, target)
            shared = [text(item) for item in table.findall(prefix(table) + 'si')]
            del table

    props = book.find(p + 'workbookPr')
    epoch1904 = props is not None and props.get('date1904') in ('true', '1')
    sheets = []
    budget = [100000, 8 * MIB]
    changed = {}
    seen = set()
    for item in children(book, 'sheets', 'sheet'):
        rel_id = next((v for k, v in item.attrib.items() if k.endswith(':id')), None)
        target = sheet_paths.get(rel_id)
        if target is None:
            continue  # Chart sheets and external references are never opened.
        if target in seen or not item.get('name'):
            fail()
        if len(seen) >= 256:
            fail(413, 'В книге больше 256 листов.')
        seen.add(target)
        root = parse_xml(package, target)
        if root.tag != prefix(root) + 'worksheet':
            fail()
        if len(sheets) in edits:
            change_sheet(root, edits[len(sheets)])
            changed[target] = xml_bytes(root)
        # A staged save always reads back the resulting XLSX before commit.
        values = {} if mode == 'stage' else sheet_values(root, shared, formats, epoch1904, mode == 'preview', budget)
        sheets.append(dict(name=item.get('name'), **values))
        del root

    if not sheets:
        fail(422, 'В книге нет листов с ячейками.')
    if edits:
        if max(edits) >= len(sheets):
            fail(400, 'Не удалось найти выбранный лист.')
        return write_changes(package, book, rels, types, changed)
    return json.dumps(dict(sheets=sheets), ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


def run():
    mode = sys.argv[1]
    if mode == 'blank':
        return blank()
    stream = sys.stdin.buffer
    edits = change_map(json.loads(stream.readline())) if mode in ('edit', 'stage') else {}
    with zipfile.ZipFile(io.BytesIO(stream.read())) as package:
        return process(package, edits, mode)


if __name__ == '__main__':
    try:
        sys.stdout.buffer.write(run())
    except MemoryError:
        fail(413, LARGE)
    except Exception:
        fail()
