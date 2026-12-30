"""Excel Place in Cell images stored as SpreadsheetML rich values."""
import base64
import hashlib
import posixpath
import struct
from dataclasses import dataclass
from xml.etree import ElementTree as ET

MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
DOC = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
RICH = 'http://schemas.microsoft.com/office/spreadsheetml/2017/richdata'
RICH_REL = 'http://schemas.microsoft.com/office/spreadsheetml/2022/richvaluerel'
RICH_TYPES = 'http://schemas.microsoft.com/office/spreadsheetml/2017/richdata2'
OFFICE_REL = 'http://schemas.microsoft.com/office/2017/06/relationships/'
TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
IMAGE_KEY = '_rvRel:LocalImageIdentifier'
METADATA_NAME = 'XLRICHVALUE'
METADATA_EXTENSION = '{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}'
MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_IMAGE_OUTPUT = 16 * 1024 * 1024

# These are the package parts for Excel's local image rich value. Part paths in
# an existing workbook come from its relationships, not these default names.
PARTS = {
    'metadata': ('xl/metadata.xml', DOC + '/sheetMetadata',
                 TYPE + 'sheetMetadata+xml', 'metadata', MAIN),
    'values': ('xl/richData/rdrichvalue.xml', OFFICE_REL + 'rdRichValue',
               'application/vnd.ms-excel.rdrichvalue+xml', 'rvData', RICH),
    'structures': ('xl/richData/rdrichvaluestructure.xml', OFFICE_REL + 'rdRichValueStructure',
                   'application/vnd.ms-excel.rdrichvaluestructure+xml', 'rvStructures', RICH),
    'links': ('xl/richData/richValueRel.xml', 'http://schemas.microsoft.com/office/2022/10/relationships/richValueRel',
              'application/vnd.ms-excel.richvaluerel+xml', 'richValueRels', RICH_REL),
    'types': ('xl/richData/rdRichValueTypes.xml', OFFICE_REL + 'rdRichValueTypes',
              'application/vnd.ms-excel.rdrichvaluetypes+xml', 'rvTypesInfo', RICH_TYPES),
}


@dataclass(frozen=True)
class CellImage:
    content_type: str
    data: bytes


def image_dimensions(data, content_type):
    if content_type == 'image/png':
        if len(data) >= 33 and data.startswith(b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR'):
            return struct.unpack_from('>II', data, 16)
        return None
    if not data.startswith(b'\xff\xd8'):
        return None
    position = 2
    while position + 4 <= len(data) and data[position] == 0xff:
        while position < len(data) and data[position] == 0xff:
            position += 1
        if position + 3 > len(data):
            return None
        marker = data[position]
        position += 1
        length = int.from_bytes(data[position:position + 2], 'big')
        if length < 2 or position + length > len(data) or marker in (0xd9, 0xda):
            return None
        if 0xc0 <= marker <= 0xcf and marker not in (0xc4, 0xc8, 0xcc) and length >= 8:
            height, width = struct.unpack_from('>HH', data, position + 3)
            return width, height
        position += length
    return None


def valid_image(data, content_type):
    size = image_dimensions(data, content_type)
    return bool(size and all(0 < n <= 8192 for n in size) and size[0] * size[1] <= 24_000_000)


def decode_image(value, fail):
    if not isinstance(value, str):
        fail(400, 'Выбери изображение PNG или JPEG.')
    header, separator, encoded = value.partition(',')
    if not separator or header not in ('data:image/png;base64', 'data:image/jpeg;base64'):
        fail(400, 'Выбери изображение PNG или JPEG.')
    if len(encoded) > 4 * ((MAX_IMAGE_BYTES + 2) // 3):
        fail(413, 'Размер изображения не должен превышать 4 МБ.')
    try:
        data = base64.b64decode(encoded, validate=True)
    except ValueError:
        fail(400, 'Не удалось прочитать изображение.')
    if len(data) > MAX_IMAGE_BYTES:
        fail(413, 'Размер изображения не должен превышать 4 МБ.')
    content_type = header[5:-7]
    if not valid_image(data, content_type):
        fail(400, 'Проверь формат и размеры изображения.')
    return CellImage(content_type, data)


def local_name(node):
    return node.tag.rsplit(':', 1)[-1] if isinstance(node.tag, str) else ''


def elements(node, name):
    return [child for child in node if local_name(child) == name] if node is not None else []


def first(node, name):
    return next(iter(elements(node, name)), None)


def child(parent, name, attributes=None):
    prefix, delimiter, _ = parent.tag.rpartition(':')
    return ET.SubElement(parent, prefix + delimiter + name, attributes or {})


def number(value, default=-1):
    # Avoid accepting arbitrarily large numeric attributes from a package.
    return int(value) if value and value.isascii() and value.isdecimal() and len(value) <= 9 else default


def at(values, index):
    return values[index] if 0 <= index < len(values) else None


def part_target(owner, relation):
    target = relation.get('Target')
    if target and relation.get('TargetMode') != 'External' and '\\' not in target:
        return posixpath.normpath(posixpath.join(posixpath.dirname(owner), target)).lstrip('/')
    return None


def relationship_part(owner):
    directory, name = posixpath.split(owner)
    return posixpath.join(directory, '_rels', name + '.rels')


def relation_id(root):
    names = {node.get('Id') for node in root}
    return next(f'rId{i}' for i in range(1, len(names) + 2) if f'rId{i}' not in names)


def add_relation(root, owner, target, relation_type):
    identifier = relation_id(root)
    child(root, 'Relationship', {'Id': identifier, 'Type': relation_type,
                                 'Target': posixpath.relpath(target, posixpath.dirname(owner))})
    return identifier


class WorkbookImages:
    def __init__(self, package, rels, content_types, parse_xml, fail):
        self.package = package
        self.names = set(package.namelist())
        self.rels = rels
        self.content_types = content_types
        self.fail = fail
        self.parse_xml = parse_xml
        self.paths = {}
        self.roots = {}
        self.modified = set()
        self.changed = {}
        self.cache = {}
        self.sources = {}
        self.replaceable = set()
        self.generated_paths = {}
        for key, (_, relation_type, _, tag, _) in PARTS.items():
            matches = [item for item in rels if item.get('Type') == relation_type]
            if not matches:
                continue
            path = part_target('xl/workbook.xml', matches[0])
            if len(matches) != 1 or path not in self.names:
                self.fail()
            root = parse_xml(package, path)
            if local_name(root) != tag:
                self.fail()
            self.paths[key], self.roots[key] = path, root
        if 'links' in self.paths:
            path = relationship_part(self.paths['links'])
            if path in self.names:
                self.paths['media_rels'] = path
                self.roots['media_rels'] = parse_xml(package, path)
                self.read_sources()

    def read_sources(self):
        metadata = self.roots.get('metadata')
        types = elements(first(metadata, 'metadataTypes'), 'metadataType')
        metadata_type = next((i + 1 for i, item in enumerate(types) if item.get('name') == METADATA_NAME), None)
        if metadata_type is None:
            return
        values = elements(self.roots.get('values'), 'rv')
        structures = elements(self.roots.get('structures'), 's')
        from_rel = {item.get('Id'): part_target(self.paths['links'], item)
                    for item in self.roots['media_rels'] if item.get('Type') == DOC + '/image'}
        links = [from_rel.get(next((value for key, value in item.attrib.items() if key.endswith(':id')), None))
                 for item in elements(self.roots.get('links'), 'rel')]
        future = next((item for item in elements(metadata, 'futureMetadata') if item.get('name') == METADATA_NAME), None)
        bindings = elements(future, 'bk')
        for vm, item in enumerate(elements(first(metadata, 'valueMetadata'), 'bk'), 1):
            entries = elements(item, 'rc')
            entry = next((node for node in entries if number(node.get('t')) == metadata_type), None)
            binding = at(bindings, number(entry.get('v'))) if entry is not None else None
            ref = next((node for node in binding.iter() if local_name(node) == 'rvb'), None) if binding is not None else None
            value = at(values, number(ref.get('i'))) if ref is not None else None
            structure = at(structures, number(value.get('s'))) if value is not None else None
            if structure is None or structure.get('t') != '_localImage':
                continue
            key = next((i for i, item in enumerate(elements(structure, 'k')) if item.get('n') == IMAGE_KEY), -1)
            link = at(elements(value, 'v'), key)
            path = at(links, number(link.text)) if link is not None else None
            if path not in self.names:
                continue
            self.sources[vm] = path
            if len(entries) == 1:
                self.replaceable.add(vm)
                self.generated_paths.setdefault(path, vm)

    def data_url(self, vm, remaining):
        path = self.sources[vm]
        if path not in self.cache:
            result = None
            data = self.changed.get(path)
            if data is None and self.package.getinfo(path).file_size <= MAX_IMAGE_BYTES:
                data = self.package.read(path)
            if data is not None:
                content_type = 'image/png' if data.startswith(b'\x89PNG') else 'image/jpeg'
                if valid_image(data, content_type):
                    if 4 * ((len(data) + 2) // 3) + 30 > remaining:
                        self.fail(413, 'Слишком большой объём изображений в таблице.')
                    result = f'data:{content_type};base64,' + base64.b64encode(data).decode('ascii')
            self.cache[path] = result
        result = self.cache[path]
        if result and len(result) > remaining:
            self.fail(413, 'Слишком большой объём изображений в таблице.')
        return result

    def add_content_type(self, path, content_type):
        child(self.content_types, 'Override', {'PartName': '/' + path, 'ContentType': content_type})
        self.modified.add('content')

    def add_image_type(self, path, extension, content_type):
        existing = next((node for node in elements(self.content_types, 'Default')
                         if node.get('Extension', '').casefold() == extension), None)
        if existing is not None:
            if existing.get('ContentType') != content_type:
                self.add_content_type(path, content_type)
            return
        entry = child(self.content_types, 'Default', {'Extension': extension, 'ContentType': content_type})
        self.content_types.remove(entry)
        first_override = first(self.content_types, 'Override')
        index = list(self.content_types).index(first_override) if first_override is not None else len(self.content_types)
        self.content_types.insert(index, entry)
        self.modified.add('content')

    def unique_path(self, path):
        stem, extension = posixpath.splitext(path)
        index = 1
        while path in self.names or path in self.paths.values() or path in self.changed:
            path = f'{stem}{index}{extension}'
            index += 1
        return path

    def part(self, key):
        if key not in self.roots:
            path, relation_type, content_type, tag, namespace = PARTS[key]
            path = self.unique_path(path)
            if key == 'links':
                while relationship_part(path) in self.names:
                    path = self.unique_path(path.removesuffix('.xml') + 'New.xml')
            self.paths[key] = path
            self.roots[key] = ET.Element(tag, {'xmlns': namespace})
            add_relation(self.rels, 'xl/workbook.xml', path, relation_type)
            self.modified.add('workbook_rels')
            self.add_content_type(path, content_type)
        return self.roots[key]

    def add_types(self):
        if 'types' in self.roots:
            return
        root = self.part('types')
        flags = child(child(root, 'global'), 'keyFlags')
        for name in ('_Self', '_DisplayString', '_Flags', '_Format', '_SubLabel', '_Attribution',
                     '_Icon', '_Display', '_CanonicalPropertyNames', '_ClassificationId'):
            rule = child(flags, 'key', {'name': name})
            if name == '_Self':
                child(rule, 'flag', {'name': 'ExcludeFromFile', 'value': '1'})
            child(rule, 'flag', {'name': 'ExcludeFromCalcComparison', 'value': '1'})
        self.modified.add('types')

    def add_metadata(self, value_index):
        root = self.part('metadata')
        types = first(root, 'metadataTypes')
        if types is None:
            types = child(root, 'metadataTypes')
            root.remove(types)
            root.insert(0, types)
        entries = elements(types, 'metadataType')
        type_index = next((i for i, entry in enumerate(entries, 1) if entry.get('name') == METADATA_NAME), None)
        if type_index is None:
            flags = dict.fromkeys(('copy', 'pasteAll', 'pasteValues', 'merge', 'splitFirst', 'rowColShift',
                                   'clearFormats', 'clearComments', 'assign', 'coerce'), '1')
            type_index = len(entries) + 1
            child(types, 'metadataType', {'name': METADATA_NAME, 'minSupportedVersion': '120000', **flags})
            types.set('count', str(type_index))
        future = next((item for item in elements(root, 'futureMetadata') if item.get('name') == METADATA_NAME), None)
        if future is None:
            future = child(root, 'futureMetadata', {'name': METADATA_NAME})
            root.remove(future)
            index = next((i for i, item in enumerate(root) if local_name(item) in ('cellMetadata', 'valueMetadata', 'extLst')), len(root))
            root.insert(index, future)
        future_index = len(elements(future, 'bk'))
        extension = child(child(child(future, 'bk'), 'extLst'), 'ext', {'uri': METADATA_EXTENSION})
        ET.SubElement(extension, 'xlrd:rvb', {'xmlns:xlrd': RICH, 'i': str(value_index)})
        future.set('count', str(future_index + 1))
        records = first(root, 'valueMetadata')
        if records is None:
            records = child(root, 'valueMetadata')
            extension_list = first(root, 'extLst')
            if extension_list is not None:
                root.remove(records)
                root.insert(list(root).index(extension_list), records)
        vm = len(elements(records, 'bk')) + 1
        child(child(records, 'bk'), 'rc', {'t': str(type_index), 'v': str(future_index)})
        records.set('count', str(vm))
        self.modified.add('metadata')
        return vm

    def add(self, image):
        extension = 'png' if image.content_type == 'image/png' else 'jpeg'
        digest = hashlib.sha256(image.data).hexdigest()
        path = f'xl/media/orbiwise-cell-{digest}.{extension}'
        if path in self.generated_paths:
            return self.generated_paths[path]
        path = self.unique_path(path)
        self.changed[path] = image.data
        self.add_image_type(path, extension, image.content_type)
        self.add_types()
        links = self.part('links')
        if 'media_rels' not in self.roots:
            self.paths['media_rels'] = relationship_part(self.paths['links'])
            self.roots['media_rels'] = ET.Element('Relationships', {'xmlns': PKG})
        media_id = add_relation(self.roots['media_rels'], self.paths['links'], path, DOC + '/image')
        link_index = len(elements(links, 'rel'))
        child(links, 'rel', {'xmlns:r': DOC, 'r:id': media_id})
        structures = self.part('structures')
        structure_entries = elements(structures, 's')
        definition = [(IMAGE_KEY, 'i'), ('CalcOrigin', 'i')]
        index = next((i for i, item in enumerate(structure_entries) if item.get('t') == '_localImage'
                      and [(key.get('n'), key.get('t')) for key in elements(item, 'k')] == definition), None)
        if index is None:
            index = len(structure_entries)
            structure = child(structures, 's', {'t': '_localImage'})
            for name, kind in definition:
                child(structure, 'k', {'n': name, 't': kind})
            structures.set('count', str(index + 1))
        values = self.part('values')
        value_index = len(elements(values, 'rv'))
        row = child(values, 'rv', {'s': str(index)})
        child(row, 'v').text = str(link_index)
        # Match Excel's observed on-disk origin for an embedded Place in Cell image.
        child(row, 'v').text = '5'
        values.set('count', str(value_index + 1))
        self.modified.update(('links', 'media_rels', 'structures', 'values'))
        vm = self.add_metadata(value_index)
        self.generated_paths[path] = vm
        self.sources[vm] = path
        self.replaceable.add(vm)
        return vm

    def part_changes(self):
        parts = {key: (self.paths[key], root) for key, root in self.roots.items()}
        parts['content'] = '[Content_Types].xml', self.content_types
        parts['workbook_rels'] = 'xl/_rels/workbook.xml.rels', self.rels
        return {**self.changed, **{parts[key][0]: ET.tostring(parts[key][1], encoding='utf-8', xml_declaration=True)
                                 for key in self.modified}}
