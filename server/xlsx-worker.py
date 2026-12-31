"""One XLSX job over stdin/stdout or against an explicitly named workbook."""
import datetime as dt
import hashlib
import io
import json
import math
import os
import posixpath
import re
import stat
import sys
import tempfile
import zipfile
from bisect import bisect_left, bisect_right
from dataclasses import dataclass, field
from pathlib import Path
from xml.etree import ElementTree as ET
from xml.parsers import expat

# Isolated Python deliberately excludes the script directory from imports.
sys.path.append(os.path.dirname(__file__))
from xlsx_cell_images import CellImage, MAX_IMAGE_OUTPUT, WorkbookImages, decode_image, number
from xlsx_cell_styles import WorkbookStyles, index as style_index
from xlsx_dimensions import MAX_COLUMN_WIDTH, MAX_ROW_HEIGHT, column_widths, resize_columns, row_height, set_row_height

MIB = 1024 * 1024
MAX_ROWS, MAX_COLS = 1048576, 16384
CELL_REF = re.compile(r'\$?([A-Z]{1,3})\$?([1-9]\d{0,6})')
CELL_COLOR = re.compile(r'#[0-9A-Fa-f]{6}')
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


@dataclass
class SheetEdits:
    cells: dict = field(default_factory=dict)
    heights: dict = field(default_factory=dict)
    widths: dict = field(default_factory=dict)


def axis_edit(item, axis, field, limits):
    index, size = item.get(axis), item[field]
    bound, limit = limits
    if (item.keys() != {'sheet', axis, field} or type(index) is not int or not 0 <= index < bound
            or type(size) is not int or not 1 <= size <= limit):
        fail(400, 'Проверь номер и размер строки или столбца.')
    return index, size


def change_map(changes):
    if not isinstance(changes, list) or not 1 <= len(changes) <= 5000:
        fail(400, 'Выбери от 1 до 5000 ячеек для изменения.')
    grouped = {}
    for item in changes:
        if not isinstance(item, dict):
            fail(400, 'Проверь данные ячеек.')
        sheet, row, col = (item.get(key) for key in ('sheet', 'row', 'col'))
        if type(sheet) is not int or sheet < 0:
            fail(400, 'Проверь номер листа.')
        if sheet not in grouped:
            grouped[sheet] = SheetEdits()
        edits = grouped[sheet]
        if 'height' in item:
            index, size = axis_edit(item, 'row', 'height', (MAX_ROWS, MAX_ROW_HEIGHT))
            edits.heights[index] = size
            continue
        if 'width' in item:
            index, size = axis_edit(item, 'col', 'width', (MAX_COLS, MAX_COLUMN_WIDTH))
            edits.widths[index] = size
            continue
        if (any(type(n) is not int or n < 0 for n in (row, col))
                or row >= MAX_ROWS or col >= MAX_COLS):
            fail(400, 'Проверь координаты ячейки.')
        if 'value' not in item and 'fill' not in item:
            fail(400, 'Укажи новое значение или заливку ячейки.')
        change = edits.cells.setdefault((row, col), {})
        if 'fill' in item:
            color = item['fill']
            if color is not None and (not isinstance(color, str) or not CELL_COLOR.fullmatch(color)):
                fail(400, 'Укажи цвет заливки в формате #RRGGBB.')
            change['fill'] = color.upper() if color else None
        if 'value' in item or 'image' in item:
            value = item.get('value')
            if (not isinstance(value, str) or len(value) > 32767
                    or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]', value)):
                fail(400, 'Проверь длину текста (до 32 767 символов).')
            if 'image' in item:
                if value:
                    fail(400, 'Изображение занимает всю ячейку.')
                value = decode_image(item['image'], fail)
            else:
                value = value.replace('\r\n', '\n').replace('\r', '\n')
            change['value'] = value
    return grouped


def write_value(cell, value, images):
    """Keep style and address. Treat pasted identifiers with leading zeroes as text."""
    p = prefix(cell)
    vm = cell.get('vm')
    if (cell.get('cm') or (vm is not None and number(vm) not in images.replaceable)
            or any(c.tag not in (p + 'f', p + 'is', p + 'v') for c in cell)):
        fail(422, SPECIAL)
    cell[:] = []
    cell.attrib.pop('t', None)
    cell.attrib.pop('vm', None)
    if not value:
        return
    if isinstance(value, CellImage):
        cell.set('t', 'e')
        cell.set('vm', str(images.add(value)))
        ET.SubElement(cell, p + 'v').text = '#VALUE!'
    elif value.startswith('='):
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
    if not updates:
        return
    targets = sorted(updates)

    def check_range(ref, targets, allow_corner):
        a, _, b = ref.partition(':')
        first, last = coords(a), coords(b or a)
        for i in range(bisect_left(targets, first), len(targets)):
            row, col = targets[i]
            if row > last[0]:
                break
            if first[1] <= col <= last[1] and not (allow_corner and targets[i] == first):
                fail(422, SPECIAL)

    for merge in children(root, 'mergeCells', 'mergeCell'):
        check_range(merge.get('ref'), targets, True)
    value_targets = [position for position in targets if 'value' in updates[position]]
    for formula in root.iter(p + 'f'):
        if formula.get('ref') and formula.get('t', 'normal') != 'normal':
            check_range(formula.get('ref'), value_targets, False)


def column_styles(root):
    spans = sorted((style_index(col.get('min')) - 1, style_index(col.get('max')), style_index(col.get('style')))
                   for col in children(root, 'cols', 'col') if 'style' in col.attrib)
    return [span[0] for span in spans], spans


def cell_style(cell, row, col, columns):
    if 's' in cell.attrib:
        return style_index(cell.get('s'))
    if 's' in row.attrib and row.get('customFormat') in ('1', 'true'):
        return style_index(row.get('s'))
    starts, spans = columns
    i = bisect_right(starts, col) - 1
    return spans[i][2] if i >= 0 and col < spans[i][1] else 0


def change_sheet(root, edits, images, styles):
    updates = edits.cells
    check_edits(root, updates)
    p = prefix(root)
    data = root.find(p + 'sheetData')
    if data is None:
        fail()
    if edits.widths:
        resize_columns(root, data, p, edits.widths, MAX_COLS, fail)
    if not updates and not edits.heights:
        return
    rows = {}
    number = -1
    for row in data.findall(p + 'row'):
        number = int(row.get('r', number + 2)) - 1
        if number in rows or number < 0 or number >= MAX_ROWS:
            fail()
        row.set('r', str(number + 1))
        rows[number] = row
    if len(rows) != len(data):
        fail(422, UNSAFE)
    for index, height in edits.heights.items():
        if index not in rows:
            rows[index] = ET.Element(p + 'row', r=str(index + 1))
        set_row_height(rows[index], height)
    dim = root.find(p + 'dimension')
    if dim is not None and updates:
        wanted = {r for r, c in updates}
        a, _, b = dim.get('ref').partition(':')
        start, end = coords(a), coords(b or a)
        first = address(min(start[0], min(wanted)), min(start[1], min(c for r, c in updates)))
        last = address(max(end[0], max(wanted)), max(end[1], max(c for r, c in updates)))
        dim.set('ref', first if first == last else first + ':' + last)

    by_row = {}
    for (r, c), change in updates.items():
        by_row.setdefault(r, {})[c] = change
    columns = column_styles(root)
    for r, changes in by_row.items():
        row = rows.get(r)
        if row is None:
            row = ET.Element(p + 'row', r=str(r + 1))
        row.attrib.pop('spans', None)
        existing = {}
        col = -1
        for cell in row.findall(p + 'c'):
            col = coords(cell.get('r'))[1] if cell.get('r') else col + 1
            if col in existing:
                fail()
            cell.set('r', address(r, col))
            existing[col] = cell
        for c, change in changes.items():
            cell = existing.get(c)
            if cell is None:
                cell = ET.Element(p + 'c', r=address(r, c))
            if 'fill' in change:
                base = cell_style(cell, row, c, columns)
                style = styles.change(base, change['fill'])
                if style != base:
                    cell.set('s', str(style))
                    existing[c] = cell
            if 'value' in change:
                formula = cell.find(p + 'f')
                if formula is not None and formula.get('t', 'normal') != 'normal':
                    fail(422, SPECIAL)
                write_value(cell, change['value'], images)
                existing[c] = cell
        row[:] = [existing[c] for c in sorted(existing)] + [child for child in row if child.tag != p + 'c']
        if len(row) or r in rows:
            rows[r] = row
    data[:] = [rows[r] for r in sorted(rows)]


def sheet_values(root, shared, formats, epoch1904, preview, budget, images, styles):
    p = prefix(root)
    data = root.find(p + 'sheetData')
    if data is None:
        fail()
    rows = cols = 0
    cells = []
    cell_images = []
    fills = []
    cell_formats = {}
    format_cells = []
    heights = []
    columns = column_styles(root)
    r = -1
    for row in data.findall(p + 'row'):
        r = int(row.get('r', r + 2)) - 1
        if not 0 <= r < MAX_ROWS:
            fail()
        if not preview:
            height = row_height(row)
            if height is not None:
                heights.append([r, height])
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
            vm = number(cell.get('vm'))
            is_image = vm in images.sources and cell.find(p + 'f') is None
            content = [] if is_image else cell_value(cell, shared, formats, epoch1904)
            style = cell_style(cell, row, c, columns)
            color = styles.color(style)
            appearance = styles.format(style)
            if content or is_image or color:
                budget[0] -= 1
                if budget[0] < 0:
                    fail(413, 'В книге больше 100 000 заполненных ячеек.')
            elif 'bottomBorder' in appearance and budget[3]:
                # Decorative borders have their own budget so they cannot make
                # a workbook with supported cell data unreadable.
                budget[3] -= 1
            else:
                continue
            rows = max(rows, r + 1)
            cols = max(cols, c + 1)
            if preview and (r >= 8 or c >= 8):
                continue
            if color:
                fills.append([r, c, color])
            if appearance:
                cell_formats[style] = appearance
                format_cells.append([r, c, style])
            if is_image and not preview:
                source = images.data_url(vm, budget[2])
                if source:
                    budget[2] -= len(source)
                    cell_images.append([r, c, source])
            if not content:
                continue
            for value in content:
                if isinstance(value, str):
                    budget[1] -= len(value)
            if budget[1] < 0:
                fail(413, LARGE)
            cells.append([r, c, *content])
    result = dict(rows=rows, cols=cols, cells=cells)
    if cell_images:
        result['images'] = cell_images
    if fills:
        result['fills'] = fills
    if format_cells:
        result['cellFormats'] = cell_formats
        result['formatCells'] = format_cells
    view = next(children(root, 'sheetViews', 'sheetView'), None)
    if view is not None and view.get('showGridLines') in ('0', 'false'):
        result['showGridLines'] = False
    if not preview:
        widths = column_widths(root, p, MAX_COLS)
        if widths:
            result['columnWidths'] = widths
        if heights:
            result['rowHeights'] = heights
    return result


def xml_bytes(root):
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def set_recalculation(book, rels, types, changed):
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


def add_styles_part(rels, types, names, changed):
    used = {rel.get('Id') for rel in rels}
    key = 1
    while f'rId{key}' in used:
        key += 1
    location = 'xl/styles.xml'
    suffix = 1
    while location in names:
        location = f'xl/orbiwiseStyles{suffix}.xml'
        suffix += 1
    ET.SubElement(rels, prefix(rels) + 'Relationship',
                  Id=f'rId{key}', Type=DOC + '/styles', Target=location[3:])
    ET.SubElement(types, prefix(types) + 'Override',
                  PartName='/' + location, ContentType=TYPE + 'styles+xml')
    changed['xl/_rels/workbook.xml.rels'] = xml_bytes(rels)
    changed['[Content_Types].xml'] = xml_bytes(types)
    return location


def write_changes(package, changed, recalculate):
    out = io.BytesIO()
    size = 0
    names = dict.fromkeys((*package.namelist(), *changed))
    if len(names) > 4096:
        fail(413, LARGE)
    with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as writer:
        for name in names:
            if recalculate and name == 'xl/calcChain.xml':
                continue
            content = changed[name] if name in changed else package.read(name)
            size += len(content)
            if size > 128 * MIB or (name in changed and len(content) > 32 * MIB):
                fail(413, LARGE)
            writer.writestr(name, content)
    if out.tell() > 32 * MIB:
        fail(413, 'Размер изменённой книги превышает 32 МБ.')
    return out.getvalue()


def is_xlsx_workbook(package, types):
    workbook_type = TYPE + 'sheet.main+xml'
    p = prefix(types)
    for part in types.findall(p + 'Override'):
        if part.get('PartName') == '/xl/workbook.xml':
            return part.get('ContentType') == workbook_type

    # Some writers assign the workbook MIME type to the XML extension.
    # In that case the package relationship must point to the workbook part.
    if not any(part.get('Extension', '').lower() == 'xml' and part.get('ContentType') == workbook_type
               for part in types.findall(p + 'Default')):
        return False
    rels = parse_xml(package, '_rels/.rels')
    return any(rel.get('Type') == DOC + '/officeDocument'
               and rel.get('TargetMode', 'Internal') == 'Internal'
               and rel.get('Target') in ('xl/workbook.xml', '/xl/workbook.xml')
               for rel in rels.findall(prefix(rels) + 'Relationship'))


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
    if not is_xlsx_workbook(package, types):
        fail(415, 'Открой обычную книгу Excel в формате XLSX.')
    book = parse_xml(package, 'xl/workbook.xml')
    p = prefix(book)
    rels = parse_xml(package, 'xl/_rels/workbook.xml.rels')
    images = WorkbookImages(package, rels, types, parse_xml, fail)
    sheet_paths = {}
    formats = {}
    shared = []
    styles_path = theme_path = styles_tree = None
    for rel in rels:
        if not rel.get('Type') or rel.get('TargetMode') == 'External':
            continue
        target = posixpath.normpath(posixpath.join('xl', rel.get('Target'))).lstrip('/')
        kind = rel.get('Type').split('/')[-1]
        if kind == 'worksheet':
            sheet_paths[rel.get('Id')] = target
        if kind == 'styles':
            styles_path = target
            styles_tree = parse_xml(package, target)
            formats = date_formats(styles_tree)
        if kind == 'theme':
            theme_path = target
        if kind == 'sharedStrings':
            table = parse_xml(package, target)
            shared = [text(item) for item in table.findall(prefix(table) + 'si')]
            del table
    styles = WorkbookStyles(styles_tree, lambda: parse_xml(package, theme_path) if theme_path in names else None, fail)

    props = book.find(p + 'workbookPr')
    epoch1904 = props is not None and props.get('date1904') in ('true', '1')
    sheets = []
    budget = [100000, 8 * MIB, MAX_IMAGE_OUTPUT, 100000]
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
            change_sheet(root, edits[len(sheets)], images, styles)
            changed[target] = xml_bytes(root)
        # A staged save always reads back the resulting XLSX before commit.
        values = {} if mode == 'stage' else sheet_values(
            root, shared, formats, epoch1904, mode == 'preview', budget, images, styles)
        sheets.append(dict(name=item.get('name'), **values))
        del root

    if not sheets:
        fail(422, 'В книге нет листов с ячейками.')
    if edits:
        if max(edits) >= len(sheets):
            fail(400, 'Не удалось найти выбранный лист.')
        changed.update(images.part_changes())
        if styles.dirty:
            if styles_path is None:
                styles_path = add_styles_part(rels, types, names, changed)
            changed[styles_path] = xml_bytes(styles.tree)
        recalculate = any('value' in change for changes in edits.values() for change in changes.cells.values())
        if recalculate:
            set_recalculation(book, rels, types, changed)
        return write_changes(package, changed, recalculate)
    return json.dumps(dict(sheets=sheets), ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


def same_file(first, second, *, compare_ctime=True):
    return (first.st_dev, first.st_ino, first.st_size, first.st_mtime_ns) == (
        second.st_dev, second.st_ino, second.st_size, second.st_mtime_ns
    ) and (not compare_ctime or first.st_ctime_ns == second.st_ctime_ns)


def version_conflict():
    fail(409, 'Таблица изменилась. Прочитай актуальную версию и проверь правки.')


def read_named_workbook(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode):
        fail(415, 'Укажи обычный файл XLSX.')
    if info.st_size > 32 * MIB:
        fail(413, 'Размер файла XLSX не должен превышать 32 МБ.')
    with path.open('rb') as file:
        opened = os.fstat(file.fileno())
        # Windows Python can report different ctimes for lstat and fstat.
        if not same_file(info, opened, compare_ctime=os.name != 'nt'):
            version_conflict()
        data = file.read(info.st_size + 1)
        if len(data) != info.st_size or not same_file(opened, os.fstat(file.fileno())):
            version_conflict()
    return info, data


def process_bytes(data, edits, mode):
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        return process(package, edits, mode)


def replace_named_workbook(path, info, data):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.orbiwise-', suffix='.tmp', delete=False) as file:
            temporary = Path(file.name)
            file.write(data)
        if os.name != 'nt':
            temporary.chmod(stat.S_IMODE(info.st_mode))
        try:
            current = path.lstat()
        except FileNotFoundError:
            version_conflict()
        if not same_file(info, current):
            version_conflict()
        os.replace(temporary, path)
        temporary = None
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def named_job(mode, arguments):
    if len(arguments) != (1 if mode == 'inspect' else 3):
        fail(400, 'Usage: inspect WORKBOOK.xlsx | apply WORKBOOK.xlsx VERSION CHANGES.json')
    path = Path(arguments[0])
    if path.suffix.lower() != '.xlsx':
        fail(415, 'Укажи файл с расширением XLSX.')
    try:
        info, data = read_named_workbook(path)
        version = hashlib.sha256(data).hexdigest()
        if mode == 'inspect':
            result = json.loads(process_bytes(data, {}, 'read'))
            for sheet in result['sheets']:
                sheet['imageCells'] = [image[:2] for image in sheet.pop('images', [])]
        else:
            if arguments[1] != version:
                version_conflict()
            with Path(arguments[2]).open('rb') as file:
                changes = file.read(8 * MIB + 1)
            if len(changes) > 8 * MIB:
                fail(413, 'Слишком большой объём изменений. Сохрани их в несколько приёмов.')
            try:
                edits = change_map(json.loads(changes))
            except ValueError:
                fail(400, 'Укажи правки в виде JSON-массива в кодировке UTF-8.')
            updated = process_bytes(data, edits, 'stage')
            process_bytes(updated, {}, 'read')
            replace_named_workbook(path, info, updated)
            version = hashlib.sha256(updated).hexdigest()
            result = {}
    except FileNotFoundError:
        fail(404, 'Не удалось найти таблицу или файл правок.')
    except PermissionError:
        fail(403, 'Нет доступа к файлу. Проверь разрешения и закрой книгу в Excel, если она открыта.')
    return json.dumps(dict(result, version=version), ensure_ascii=False).encode('utf-8')


def run():
    mode = sys.argv[1]
    if mode == 'blank':
        return blank()
    if mode in ('inspect', 'apply'):
        return named_job(mode, sys.argv[2:])
    stream = sys.stdin.buffer
    edits = change_map(json.loads(stream.readline())) if mode in ('edit', 'stage') else {}
    return process_bytes(stream.read(), edits, mode)


if __name__ == '__main__':
    try:
        sys.stdout.buffer.write(run())
    except MemoryError:
        fail(413, LARGE)
    except Exception:
        fail()
