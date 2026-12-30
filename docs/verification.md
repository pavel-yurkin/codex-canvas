# Verification

Use Node.js 24+, pnpm and Python 3.9+ (`python3` on your executable search path). Run these checks in a disposable copy if a running launcher serves this checkout. The server reads `dist/` on each request. The following commands copy the application and test inputs, leaving local workspaces and the original build in place.

```sh
scratch=$(mktemp -d)
mkdir "$scratch/app"
cp -R index.html package.json pnpm-lock.yaml pnpm-workspace.yaml vite.config.js public src server tests scripts macos "$scratch/app/"
cd "$scratch/app"
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

## Server

Start the copied server with separate storage roots, an unused loopback port and no live CLI.

```sh
PORT=0 CANVAS_VAULT_DIR="$scratch/legacy" CANVAS_WORKSPACES_DIR="$scratch/storage" \
  CODEX_HOME="$scratch/codex" CANVAS_CODEX_BIN="$scratch/no-cli" pnpm start
```

In another terminal, set `base` to the URL printed at startup. Query the routes in order.

```sh
curl -fsS "$base/api/health"
curl -fsS "$base/api/workspaces"
curl -fsS "$base/api/board"
curl -fsS "$base/api/workspaces"
```

Health and listing should leave the roots untouched. The explicit legacy board request initializes only the temporary legacy folder. The folder list then includes its `default` ID. Stop this test server with Ctrl+C.

The static server tests in `server/static-files.test.js` use temporary files. They cover HTML and asset cache headers, rejected paths, full MP4 playback requests, byte ranges, invalid ranges and body-free HEAD responses. To check the animated theme manually, select **Аниме**, pause the clip, resume it and switch tabs. The clip should keep its position when paused and stop when the page is hidden.

On macOS, check the Swift launcher in an empty temporary directory after building.

```sh
ORBIWISE_APP_DIR="$scratch/Applications" ./macos/install-launcher.sh
codesign --verify --strict "$scratch/Applications/Orbiwise.app"
plutil -lint "$scratch/Applications/Orbiwise.app/Contents/Info.plist"
```

These commands check packaging without launching another server or replacing your installed app.

## Chat forks

Run the focused checks from the disposable copy. The HTTP test starts its own loopback server and a simulated Codex CLI. It needs no sign-in.

```sh
node --test tests/chat-fork-api.test.js tests/chat-fork-board.test.js \
  tests/codex-fork.test.js tests/folder-layout.test.js tests/workspace-tabs.test.js
```

The checks cover opening a chat with deferred history, copying its attachments and incoming links, and continuing only the new thread. They also cover a concurrent folder refresh, a busy chat, rollback after a failed write, and restoring split panes and pinned tabs.

To check the interface without a live CLI, start the temporary server above and open its `/?workspace=default` page in a fresh browser profile.

1. Create an empty chat card and select **Разветвить чат** in its header. Look for a second card in the same folder, clear of the original.
2. Open the original in a tab, type a draft and select **Разветвить**. Check that the copy opens beside it with an empty composer. The original should still contain the draft.
3. Fork the copy from the second pane. Check that the new tab opens in the first pane and the earlier tab is still available. Reload the page and check that both panes return.

## Browser

After building, run `pnpm test:browser` with Google Chrome, Poppler, LibreOffice and `zip` installed. Playwright Core is a development dependency. Most checks serve local fixtures to the browser. The full integration check runs a real loopback server and a simulated CLI, with temporary storage roots. It never needs a signed-in account.

```sh
pnpm test:browser
SHOTS="$scratch/screens" node scripts/check-orbiwise.mjs
node scripts/check-tables.mjs dist "$scratch/table.png"
```

The integration check covers the seven themes, folder creation, dropping a connector on a card, link labels, Markdown links on disk, backlinks, navigation, split panes, the context picker, sending a message, reloading, drawing, graph navigation, disconnecting, export, renaming and creating the example. It verifies the exact sources passed to the CLI. The optional `SHOTS` directory receives screenshots of synthetic data.

The spreadsheet check (`node scripts/check-spreadsheets.mjs`) uses a temporary folder and Python 3.9+. It verifies local XLSX creation and import, range paste, formulas, undo and redo, tab drafts, saved bytes and canvas previews. Saving an imported copy must leave the original and the other workbook unchanged. Set `BROWSER=webkit` to use an installed Playwright WebKit.

The session check (`node scripts/check-session.mjs`) restarts the browser with a disposable profile and synthetic folders. It checks automatic reopening, direct links, explicit closure, missing folders, canvas and graph cameras, late chat synchronization, split panes, pins, draft text, image attachments and chat settings. The reading check (`node scripts/check-reading-positions.mjs`) covers Markdown, deferred chat history and focus across a split. Both accept `BROWSER=webkit`.

The drawing check covers each tool, a fast eraser gesture, constrained shapes, width and color changes, undo and redo, panning, zoom and reload. It checks both the saved data and canvas pixels. The graph check verifies background routing, selection, node and folder dragging, position reset, and keyboard navigation.

The folder menu check hides a parent and the active workspace, reloads the page and restores them. It also opens and cancels the Trash confirmation. Any request that would modify the test catalog fails the check.

The canvas removal check verifies Delete, Backspace, toolbar and context menu actions, cancellation, hiding and restoring cards, closing deleted tabs and retrying after a partial failure. It covers chat transcripts, unopened chats, unsent drafts and mixed selections. A temporary workspace registry moves files to a test directory in place of the system Trash.

The [quick chat checks](#quick-chat-placement) use a temporary server, two workspaces and a simulated CLI. They cover keyboard and toolbar placement, saved bindings, split panes, drafts and the model settings sent to Codex.

The folder creation check uses the board writer in a temporary directory. It verifies the sidebar context menu in an empty workspace, a populated tree and a narrow pane. It checks keyboard access, cancellation, nested paths on disk, placement, focus and reload.

The Markdown creation check places empty notes on a temporary board and inside a nested folder at a reduced zoom level. It verifies the click position, filenames, Escape cancellation and the file picker for importing an existing note.

The chat check renders a synthetic reply in a narrow tab. It checks inline and display math, literal code, unsupported TeX, scroll position and a chart that loads only on click. It also checks that the chart can handle input without access to the parent document. The HTTP tests in `tests/chat-visualization-api.test.js` cover path restrictions, file limits and response headers using temporary folders.

The table check uses 50 rows and five columns. It verifies column alignment, nested formatting, empty cells, literal pipes, navigation in a narrow pane, raw Markdown, insertion, undo, redo, autosave and reload. It also checks that a plain click edits a link and a modified click opens a linked note or a separate web tab. The script intercepts the external URL locally. The second argument is an optional screenshot path.

For WebKit, install the Playwright browser in the scratch directory and run the compatible checks. The large graph performance check requires Chrome's DevTools Protocol. The integration check also opens a small graph in WebKit.

```sh
export PLAYWRIGHT_BROWSERS_PATH="$scratch/browsers"
pnpm exec playwright-core install webkit
for script in scripts/check-*.mjs; do
  [ "$script" = scripts/check-graph.mjs ] || BROWSER=webkit node "$script" || exit 1
done
```

## Quick chat placement

Run these focused checks from the disposable build. The last command requires the WebKit installation described above.

```sh
node --test tests/chat-shortcuts.test.js tests/chat-defaults-api.test.js
node scripts/check-chat-shortcuts.mjs
BROWSER=webkit node scripts/check-chat-shortcuts.mjs
```

For a manual check, open a disposable workspace and use the [default shortcuts](../README.md#quick-chats).

| Action | Expected result |
| --- | --- |
| Select **Рука** and press 1 through 4 individually. Then press the physical V key in either keyboard layout. | The digits leave the hand active. V selects the cursor. |
| Press ⌘1, switch to ⌘3 and cancel with Escape, V or a second ⌘3. | The highlighted model changes. No chat or transcript is created. |
| Zoom out, press ⌘2 and click inside a nested folder. | One Sol Ultra card appears under the pointer. The message field has focus, the zoom stays the same and the transcript belongs to the inner folder. |
| Repeat the placement from a chat tab that has an unsent draft. | A separate card appears on the canvas. Returning to the original tab restores its draft. |
| Assign ⌘4 to **Создать и привязать**, place a chat, reload and press ⌘4. | The same chat opens in a tab. No duplicate is created. |

## Performance

Run `pnpm bench` for the six benchmark scripts. Use `node scripts/check-graph.mjs` to measure the graph UI separately. Keep the same scripts, dependencies, machine and browser for both builds. Repeat the runs in alternating order. Review the assertions as well as the medians. To measure a cold Markdown index, start a new process for each first scan.

| Command | Workload and measurement |
| --- | --- |
| `node scripts/bench-sync.mjs` | First discovery and unchanged refresh of 3,000 files, 600 chat records and 10 folders |
| `node scripts/bench-markdown.mjs` | First scan, repeat scan and one edit across 1,000 notes with 2,000 links. Also measures 20 completion queries and preview title extraction. |
| `node scripts/bench-context.mjs` | Compares full and selective snapshots within one build. Checks that the link index and six linked sources match across 80 chats of 100 messages and 150 notes. |
| `node scripts/bench-graph.mjs` | Edge routing at fixed positions for 2,000 cards and 2,990 connections, with zero, one or 100 folders |
| `node scripts/bench-canvas.mjs dist` | Chrome JavaScript execution time for startup and typing ten characters beside 600 notes and an 80-message chat. Also checks panning, zooming and image recovery on focus. |
| `node scripts/bench-xlsx.mjs` | Three fresh local workbooks per size, with 10,000 or 100,000 populated cells. Times the first and repeated preview, linked context, full read, single-cell save and preview after saving. |

These measurements exclude real Codex response times. Browser script duration excludes time spent waiting for input, network and painting. Graph routing excludes layout and drawing.

### Orbiwise 2.0 reference run

Local measurements with Node.js 24.24.0, Chrome 159 and Python 3.9.6 on macOS. Values are medians in milliseconds. The two columns compare the same synthetic workloads before and after the performance review. Changes in a few milliseconds can come from normal timing variation.

| Operation | Before (ms) | After (ms) | Runs |
| --- | ---: | ---: | ---: |
| Canvas startup with 600 notes, JavaScript | 83 | 78 | 5 |
| Typing ten characters in a chat tab, JavaScript | 16 | 11 | 5 |
| Opening a graph of 2,000 notes and 2,990 connections, main-thread JavaScript | 127 | 127 | 5 |
| Highlighting a node in that graph, main-thread JavaScript | 39 | 10 | 5 |
| Routing without folders | 61.81 | 46.12 | 7 |
| Routing with one folder | 117.95 | 73.91 | 7 |
| Routing with 100 folders | 52.95 | 40.19 | 7 |
| First folder sync | 17.16 | 15.54 | 9 |
| Unchanged folder sync | 11.47 | 10.57 | 9 |
| Repeat Markdown scan | 37.56 | 29.78 | 7 |
| Scan after one file changed | 34.34 | 29.78 | 7 |
| Twenty note completion requests | 1.10 | 1.19 | 9 |
| Reading six chat sources from the selective snapshot | 0.49 | 0.46 | 11 |

Large graphs show straight lines while a worker computes obstacle detours. The graph script verifies the final routes separately from the main-thread timing. Routing first checks nearby obstacles, then skips steps that cannot improve the path. Highlighting keeps measurements for unchanged cards. The chat context benchmark compares a full board snapshot (7.38 ms) with the selective one (0.46 ms), checking that both return identical sources.

### XLSX measurements

The following paired runs use a fresh 100,000-cell workbook for each trial, with one text column and nine numeric columns. The benchmark calls the server functions directly and checks the results. Times exclude workbook generation, HTTP, screen rendering and any model response.

| Operation | Before (ms) | After (ms) | Runs |
| --- | ---: | ---: | ---: |
| First preview | 166.27 | 153.44 | 3 |
| Repeated preview | 167.37 | 0.39 | 3 |
| Linked chat context after preview | 166.87 | 0.40 | 3 |
| Full workbook read | 219.06 | 193.09 | 3 |
| Save one cell | 575.31 | 450.22 | 3 |
| Preview after save | 167.04 | 0.31 | 3 |

Each preview request still checks the file and reads its bytes. The server uses a content digest to reuse up to 32 small samples of A1:H8 per worksheet. An external edit changes the digest. A save validates the complete updated workbook before replacing the original and supplies the next preview. File size, compression, sheet count and cell contents all affect these times.
