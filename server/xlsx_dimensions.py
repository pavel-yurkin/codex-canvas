"""Sparse SpreadsheetML row and column dimensions at 96 CSS pixels per inch."""
import math
from copy import copy
from xml.etree import ElementTree as ET

MAX_ROW_HEIGHT = 545
MAX_COLUMN_WIDTH = 1785
# SpreadsheetML measures a column using the Normal font's widest digit.
# Calibri 11 has a 7px maximum digit width at Excel's reference 96 DPI.
DIGIT_WIDTH = 7


def positive_size(value):
    if value is None:
        return None
    try:
        size = float(value)
    except ValueError:
        return None
    return size if math.isfinite(size) and size > 0 else None


def row_height(row):
    points = positive_size(row.get('ht'))
    if points is None:
        return None
    return max(1, math.floor(min(points, MAX_ROW_HEIGHT * 3 / 4) * 4 / 3 + 0.5))


def set_row_height(row, pixels):
    row.set('ht', format(pixels * 3 / 4, 'g'))
    row.set('customHeight', '1')


def column_bounds(column, max_columns):
    try:
        first, last = int(column.get('min')), int(column.get('max'))
    except (TypeError, ValueError):
        return None
    return (first - 1, last) if 1 <= first <= last <= max_columns else None


def column_widths(root, prefix, max_columns):
    spans = []
    for group in root.findall(prefix + 'cols'):
        for column in group.findall(prefix + 'col'):
            bounds = column_bounds(column, max_columns)
            width = positive_size(column.get('width'))
            if bounds is not None and width is not None:
                # OOXML stores character units with both cell padding and gridline included.
                width = min(width, MAX_COLUMN_WIDTH / DIGIT_WIDTH)
                pixels = int((256 * width + 128 // DIGIT_WIDTH) * DIGIT_WIDTH / 256)
                spans.append([*bounds, max(1, pixels)])
    return sorted(spans, key=lambda span: span[0])


def column_segment(tag, source, start, end, width=None):
    column = ET.Element(tag) if source is None else copy(source)
    if source is not None:
        column.attrib = source.attrib.copy()
    column.set('min', str(start + 1))
    column.set('max', str(end))
    if width is not None:
        units = (width * 256 // DIGIT_WIDTH) / 256
        column.set('width', str(units))
        column.set('customWidth', '1')
        column.attrib.pop('bestFit', None)
    return column


def resize_columns(root, data, prefix, widths, max_columns, fail):
    groups = root.findall(prefix + 'cols')
    if not groups:
        group = ET.Element(prefix + 'cols')
        root.insert(list(root).index(data), group)
        groups = [group]

    pending = iter(sorted(widths.items()))
    edit = next(pending, None)
    previous_end = 0
    tag = prefix + 'col'
    for group in groups:
        resized = []
        for column in group:
            if column.tag != tag:
                resized.append(column)
                continue
            bounds = column_bounds(column, max_columns)
            if bounds is None or bounds[0] < previous_end:
                fail(422, 'В книге некорректно указаны диапазоны столбцов.')
            start, end = bounds
            previous_end = end
            while edit is not None and edit[0] < start:
                index, pixels = edit
                resized.append(column_segment(tag, None, index, index + 1, pixels))
                edit = next(pending, None)
            if edit is None or edit[0] >= end:
                resized.append(column)
                continue
            while edit is not None and edit[0] < end:
                index, pixels = edit
                if index > start:
                    resized.append(column_segment(tag, column, start, index))
                resized.append(column_segment(tag, column, index, index + 1, pixels))
                start = index + 1
                edit = next(pending, None)
            if start < end:
                resized.append(column_segment(tag, column, start, end))
        group[:] = resized
    while edit is not None:
        index, pixels = edit
        groups[-1].append(column_segment(tag, None, index, index + 1, pixels))
        edit = next(pending, None)
