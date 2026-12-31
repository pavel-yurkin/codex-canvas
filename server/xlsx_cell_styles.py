"""Cell appearance backed by the workbook's own OOXML style records."""
import colorsys
import math
import re
from copy import deepcopy
from xml.etree import ElementTree as ET

MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
RGB = re.compile(r'(?:[\da-f]{2})?([\da-f]{6})', re.ASCII | re.IGNORECASE)
THEME_KEYS = 'lt1 dk1 lt2 dk2 accent1 accent2 accent3 accent4 accent5 accent6 hlink folHlink'.split()
INDEXED_RGB = (
    '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF '
    '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF '
    '800000 008000 000080 808000 800080 008080 C0C0C0 808080 '
    '9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF '
    '000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF '
    '00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 '
    '3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 '
    '003366 339966 003300 333300 993300 993366 333399 333333'
).split()
EMPTY_STYLE = dict(numFmtId='0', fontId='0', fillId='0', borderId='0')


def rgb(value):
    match = RGB.fullmatch(value or '')
    return '#' + match[1].upper() if match else None


def index(value):
    return int(value) if value and value.isascii() and value.isdecimal() and len(value) <= 9 else 0


def at(items, key):
    return items[key] if 0 <= key < len(items) else None


def descendants(node, *tags):
    for tag in tags[:-1]:
        node = node.find(tag) if node is not None else None
    return node.findall(tags[-1]) if node is not None else []


def defaults():
    tree = ET.fromstring('''<styleSheet><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
    <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
    <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>''')
    tree.set('xmlns', MAIN)
    return tree


def style_key(node):
    return tuple(sorted(node.attrib.items())), tuple(ET.tostring(child) for child in node)


class WorkbookStyles:
    def __init__(self, tree, load_theme, fail):
        self.fail = fail
        self.load_theme = load_theme
        self.theme = None
        self.dirty = False
        self.colors = {}
        self.style_ids = None
        self.set_tree(tree)

    def set_tree(self, tree):
        self.tree = tree
        self.p = tree.tag.rpartition(':')[0] + ':' if tree is not None and ':' in tree.tag else ''
        p = self.p
        self.fill_group = tree.find(p + 'fills') if tree is not None else None
        self.xf_group = tree.find(p + 'cellXfs') if tree is not None else None
        self.fills = [] if self.fill_group is None else self.fill_group.findall(p + 'fill')
        self.xfs = [] if self.xf_group is None else self.xf_group.findall(p + 'xf')
        self.bases = descendants(tree, p + 'cellStyleXfs', p + 'xf')
        self.fonts = descendants(tree, p + 'fonts', p + 'font')
        self.borders = descendants(tree, p + 'borders', p + 'border')
        self.formats = {}
        self.indexed = [
            item.get('rgb') for item in descendants(tree, p + 'colors', p + 'indexedColors', p + 'rgbColor')
        ]
        self.rgb_ids = {}
        self.none_id = None
        for key, fill in enumerate(self.fills):
            pattern = fill.find(p + 'patternFill')
            if pattern is None:
                continue
            kind = pattern.get('patternType', 'none')
            if kind == 'none' and self.none_id is None:
                self.none_id = key
            if kind == 'solid':
                foreground = pattern.find(p + 'fgColor')
                color = rgb(foreground.get('rgb')) if foreground is not None and not foreground.get('tint') else None
                if color:
                    self.rgb_ids.setdefault(color, key)

    def fill_id(self, xf):
        if xf is not None and xf.get('applyFill') in ('0', 'false'):
            xf = at(self.bases, index(xf.get('xfId')))
        return index(xf.get('fillId')) if xf is not None else 0

    def resolve(self, foreground):
        color = rgb(foreground.get('rgb'))
        if not color and 'indexed' in foreground.attrib:
            i = index(foreground.get('indexed'))
            color = rgb(at(self.indexed, i) or at(INDEXED_RGB, i))
        if not color and 'theme' in foreground.attrib:
            if self.theme is None:
                root = self.load_theme()
                lineage = [] if root is None else root.iter()
                scheme = next((node for node in lineage
                               if isinstance(node.tag, str) and node.tag.rpartition(':')[-1] == 'clrScheme'), [])
                self.theme = {node.tag.rpartition(':')[-1]: rgb(node[0].get('lastClr') or node[0].get('val'))
                              for node in scheme if isinstance(node.tag, str) and len(node)}
            color = self.theme.get(at(THEME_KEYS, index(foreground.get('theme'))))
        if color and 'tint' in foreground.attrib:
            try:
                tint = float(foreground.get('tint'))
            except ValueError:
                return color
            if -1 <= tint <= 1:
                channels = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
                hue, light, saturation = colorsys.rgb_to_hls(*channels)
                light = light * (1 + tint) if tint < 0 else light + (1 - light) * tint
                color = '#' + ''.join(f'{round(value * 255):02X}' for value in colorsys.hls_to_rgb(hue, light, saturation))
        return color

    def color(self, style):
        key = self.fill_id(at(self.xfs, style))
        if key not in self.colors:
            fill = at(self.fills, key)
            pattern = None if fill is None else fill.find(self.p + 'patternFill')
            foreground = None if pattern is None or pattern.get('patternType') != 'solid' else pattern.find(self.p + 'fgColor')
            self.colors[key] = self.resolve(foreground) if foreground is not None else None
        return self.colors[key]

    def format(self, style):
        if style not in self.formats:
            self.formats[style] = self.read_format(at(self.xfs, style))
        return self.formats[style]

    def read_format(self, xf):
        if xf is None:
            return {}
        p = self.p
        result = {}
        base = at(self.bases, index(xf.get('xfId')))

        def applied(subset):
            return base if xf.get('apply' + subset) in ('0', 'false') else xf

        font_record = applied('Font')
        font_id = 0 if font_record is None else index(font_record.get('fontId'))
        font = at(self.fonts, font_id) if font_record is not None else None
        if font is not None:
            color = font.find(p + 'color')
            if color is not None and (resolved := self.resolve(color)):
                result['color'] = resolved
            for tag, name in (('b', 'bold'), ('i', 'italic')):
                flag = font.find(p + tag)
                if flag is not None and flag.get('val', '1') in ('1', 'true'):
                    result[name] = True
            size = font.find(p + 'sz')
            try:
                points = float(size.get('val', '0')) if size is not None else 0
            except ValueError:
                points = 0
            # The workbook's first font is the baseline. Orbiwise's generated
            # style table uses the ordinary Calibri 11 baseline for fill edits.
            if math.isfinite(points) and points > 0 and (font_id != 0 or points != 11):
                result['fontSize'] = round(max(6, min(96, points * 4 / 3)), 2)

        alignment_record = applied('Alignment')
        alignment = alignment_record.find(p + 'alignment') if alignment_record is not None else None
        if alignment is not None:
            for name, options in (('horizontal', ('left', 'center', 'right')), ('vertical', ('top', 'center', 'bottom'))):
                if alignment.get(name) in options:
                    result[name] = alignment.get(name)
            if alignment.get('wrapText') in ('1', 'true'):
                result['wrap'] = True

        border_record = applied('Border')
        border = at(self.borders, index(border_record.get('borderId'))) if border_record is not None else None
        bottom = border.find(p + 'bottom') if border is not None else None
        if bottom is not None and bottom.get('style') == 'thin':
            color = bottom.find(p + 'color')
            result['bottomBorder'] = (self.resolve(color) if color is not None else None) or '#000000'
        return result

    def append_fill(self, color):
        p = self.p
        fill = ET.SubElement(self.fill_group, p + 'fill')
        pattern = ET.SubElement(fill, p + 'patternFill', patternType='solid' if color else 'none')
        if color:
            ET.SubElement(pattern, p + 'fgColor', rgb='FF' + color[1:])
            ET.SubElement(pattern, p + 'bgColor', indexed='64')
        self.fills.append(fill)
        self.fill_group.set('count', str(len(self.fills)))
        self.dirty = True
        return len(self.fills) - 1

    def change(self, style, color):
        if not self.fills and color is None:
            return style
        if self.tree is None:
            self.set_tree(defaults())
        if self.fill_group is None or self.xf_group is None or style >= len(self.xfs):
            self.fail(422, 'В книге повреждены стили ячеек.')
        if color is None:
            if self.none_id is None:
                self.none_id = self.append_fill(None)
            target = self.none_id
        else:
            if color not in self.rgb_ids:
                self.rgb_ids[color] = self.append_fill(color)
            target = self.rgb_ids[color]
        base = self.xfs[style]
        if self.fill_id(base) == target:
            return style
        new = deepcopy(base)
        new.set('fillId', str(target))
        new.set('applyFill', '1')
        if self.style_ids is None:
            self.style_ids = {style_key(xf): i for i, xf in enumerate(self.xfs)}
        key = style_key(new)
        if key not in self.style_ids:
            if len(self.xfs) >= 65490:
                self.fail(413, 'В книге слишком много стилей ячеек.')
            self.style_ids[key] = len(self.xfs)
            self.xfs.append(new)
            self.xf_group.append(new)
            self.xf_group.set('count', str(len(self.xfs)))
            self.dirty = True
        return self.style_ids[key]
