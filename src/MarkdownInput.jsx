import { useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react';
import { acceptCompletion, autocompletion, pickedCompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, isolateHistory, redo, undo } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { Compartment, EditorState, Text } from '@codemirror/state';
import { drawSelection, EditorView, keymap, placeholder } from '@codemirror/view';
import { GFM } from '@lezer/markdown';
import { highlightMarkdown, liveMarkdown } from './live-markdown.js';
import { insertTable } from './markdown-tables.js';
import { readViewState, trackPosition } from './view-state.js';
import { wikiMarkdown } from './wiki-markdown-syntax.js';

const displayMode = new Compartment();
const editability = new Compartment();
const rawMarkdown = EditorView.editorAttributes.of({ class: 'md-editor-raw' });
const readOnlyExtensions = [EditorState.readOnly.of(true), EditorView.editable.of(false)];
const editableExtensions = [];
const literalMarkdown = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'HTMLBlock', 'CommentBlock', 'Link', 'Image']);

function completeNote(view, completion, from, to) {
  const { state } = view;
  const following = state.sliceDoc(to, state.doc.lineAt(to).to);
  const existing = /^([^\[\]#|]*)((?:[#|][^\[\]]*)?\]\])/.exec(following);
  const closing = existing?.[2] ?? ']]';
  const end = to + (existing?.[0].length ?? (following.startsWith(']') ? 1 : 0));
  const insert = completion.reference + closing;
  view.dispatch({
    changes: { from, to: end, insert },
    selection: { anchor: from + insert.length },
    annotations: [pickedCompletion.of(completion), isolateHistory.of('full')],
    scrollIntoView: true,
    userEvent: 'input.complete',
  });
}

function noteCompletions({ state, pos }, id, session) {
  if (!session.noteLinks || !state.selection.main.empty || state.readOnly) return null;
  const line = state.doc.lineAt(pos);
  const prefixFrom = Math.max(line.from, pos - 512);
  const prefix = state.sliceDoc(prefixFrom, pos);
  const match = /(\\*)\[\[([^\[\]#|\r\n]*)$/.exec(prefix);
  if (!match || match[1].length % 2) return null;
  const opening = prefixFrom + match.index + match[1].length;
  if (opening > line.from && /[\[!]/.test(state.sliceDoc(opening - 1, opening))) return null;
  for (let node = syntaxTree(state).resolveInner(opening, 1); node; node = node.parent) {
    if (literalMarkdown.has(node.name)) return null;
  }
  const options = session.noteLinks.suggest(id, match[2]).map(({ title, path, reference }) => ({
    label: title,
    detail: path,
    reference,
    apply: completeNote,
  }));
  return options.length ? { from: opening + 2, options, filter: false } : null;
}

function lineSeparator(source) {
  const breaks = /\r\n|[\r\n]/g;
  const separator = breaks.exec(source)?.[0] ?? '\n';
  if (separator === '\n') return separator;
  for (let next = breaks.exec(source); next; next = breaks.exec(source)) {
    if (next[0] !== separator) return '\n';
  }
  return separator;
}

function applyFormat(view, transform, format) {
  if (!view || view.state.readOnly || view.composing) return false;
  const { from, to } = view.state.selection.main;
  const before = view.state.doc.toString();
  const { value, start, end } = transform(before, from, to, format);
  if (before === value) return true;

  let first = 0;
  const maximumPrefix = Math.min(before.length, value.length);
  while (first < maximumPrefix && before[first] === value[first]) first += 1;
  let last = before.length;
  let insertedEnd = value.length;
  while (last > first && insertedEnd > first && before[last - 1] === value[insertedEnd - 1]) {
    last -= 1;
    insertedEnd -= 1;
  }
  view.dispatch({
    changes: { from: first, to: last, insert: Text.of(value.slice(first, insertedEnd).split('\n')) },
    selection: { anchor: start, head: end },
    scrollIntoView: true,
    userEvent: 'input.format',
  });
  view.focus();
  return true;
}

function createState(source, session, id, preview, shortcuts) {
  const separator = lineSeparator(source);
  return EditorState.create({
    doc: source,
    extensions: [
      EditorState.lineSeparator.of(separator),
      EditorState.phrases.of({ Completions: 'Подсказки по заметкам' }),
      EditorView.clipboardInputFilter.of(text => text.replace(/\r\n|[\r\n]/g, separator)),
      EditorView.contentAttributes.of({ 'aria-label': 'Текст Markdown', spellcheck: 'false', autocapitalize: 'off' }),
      EditorView.darkTheme.of(true),
      EditorView.lineWrapping,
      drawSelection(),
      placeholder('Начни писать…'),
      history(),
      keymap.of([
        ...shortcuts, ...historyKeymap,
        { key: 'Ctrl-z', run: undo, shift: redo },
        { key: 'Ctrl-y', run: redo },
        { key: 'Tab', run: acceptCompletion },
      ]),
      markdown({ extensions: [GFM, wikiMarkdown, highlightMarkdown] }),
      autocompletion({
        override: [context => noteCompletions(context, id, session)],
        tooltipClass: () => 'md-note-completion',
        icons: false,
        maxRenderedOptions: 8,
        interactionDelay: 0,
      }),
      displayMode.of(preview),
      keymap.of(defaultKeymap),
      editability.of(editableExtensions),
      EditorView.updateListener.of(update => {
        if (!update.docChanged) return;
        const markdown = update.state.sliceDoc();
        session.markdown = markdown;
        session.onChange?.(markdown);
      }),
    ],
  });
}

// Anchor to a visible text position, not CodeMirror's estimated total height.
// Wrapped lines and the split pane width can change between sessions.
function editorPosition(view) {
  if (view.scrollDOM.scrollTop <= 0) return null;
  const { top, left, width } = view.scrollDOM.getBoundingClientRect();
  const anchor = view.posAtCoords({ x: left + width / 2, y: top + 8 }, false);
  const coords = view.coordsAtPos(anchor);
  return coords ? { anchor, margin: coords.top - top } : null;
}

function restorePosition(id, length) {
  const saved = readViewState('markdown', id);
  if (!Number.isSafeInteger(saved?.anchor) || saved.anchor < 0 || !Number.isFinite(saved.margin)) return;
  return EditorView.scrollIntoView(Math.min(saved.anchor, length), { y: 'start', yMargin: saved.margin });
}

export default function MarkdownInput({ id, chat, session, raw, readOnly, autoFocus, formats, transform, onChange, noteLinks, ref }) {
  const parent = useRef(null);
  const activeView = useRef(null);
  const preview = useMemo(() => liveMarkdown({
    id, chat, onOpenNote: reference => session.noteLinks?.open(id, reference),
  }), [id, chat, session]);
  const shortcuts = useMemo(() => formats.filter(item => item.key).flatMap(format => {
    const run = view => applyFormat(view, transform, format);
    return [{ key: 'Mod-' + format.key, run }, { key: 'Ctrl-' + format.key, run }];
  }), [formats, transform]);

  useImperativeHandle(ref, () => ({
    format: item => applyFormat(activeView.current, transform, item),
    insertTable: () => insertTable(activeView.current),
  }), [transform]);

  useLayoutEffect(() => {
    session.onChange = onChange;
    session.noteLinks = noteLinks;
    return () => {
      delete session.onChange;
      delete session.noteLinks;
    };
  }, [session, onChange, noteLinks]);

  useLayoutEffect(() => {
    const state = session.state ?? createState(session.markdown, session, id, preview, shortcuts);
    const view = new EditorView({
      state,
      parent: parent.current,
      scrollTo: session.scroll ?? restorePosition(id, state.doc.length),
    });
    const stopTracking = trackPosition(view.scrollDOM, 'markdown', id, () => editorPosition(view));
    activeView.current = view;
    return () => {
      stopTracking();
      session.state = view.state;
      session.scroll = view.scrollSnapshot();
      activeView.current = null;
      view.destroy();
    };
  }, [session, id, preview, shortcuts]);

  useLayoutEffect(() => {
    const view = activeView.current;
    const display = raw ? rawMarkdown : preview;
    const editable = readOnly ? readOnlyExtensions : editableExtensions;
    const effects = [];
    if (displayMode.get(view.state) !== display) effects.push(displayMode.reconfigure(display));
    if (editability.get(view.state) !== editable) effects.push(editability.reconfigure(editable));
    if (effects.length) view.dispatch({ effects });
  }, [session, preview, raw, readOnly]);

  useLayoutEffect(() => {
    if (autoFocus) activeView.current?.focus();
  }, [autoFocus]);

  return <div ref={parent} className="md-editor-input" />;
}
