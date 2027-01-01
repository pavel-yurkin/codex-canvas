# Verification

Use Node.js 24+, pnpm and Python 3.9+ (`python.exe` on Windows, `python3` on macOS and Linux). Run these checks in a disposable copy if a running launcher serves this checkout. The server reads `dist/` on each request. The following commands copy the application and test inputs, leaving local workspaces and the original build in place.

```sh
scratch=$(mktemp -d)
mkdir "$scratch/app"
cp -R index.html package.json pnpm-lock.yaml pnpm-workspace.yaml vite.config.js public src server tests scripts macos "$scratch/app/"
cd "$scratch/app"
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

Run the equivalent from the repository root in PowerShell on Windows.

```powershell
$verifyRoot = Join-Path ([IO.Path]::GetTempPath()) ('orbiwise-verify-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $verifyRoot | Out-Null
$verifyCopy = New-Item -ItemType Directory -Path (Join-Path $verifyRoot 'app')
$verifyInputs = 'index.html', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'vite.config.js', 'public', 'src', 'server', 'tests', 'scripts', 'windows'
Copy-Item -LiteralPath $verifyInputs -Destination $verifyCopy.FullName -Recurse
Set-Location -LiteralPath $verifyCopy.FullName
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

Set the same server options in PowerShell. Use `Invoke-RestMethod` for the four requests above, with the printed loopback address as the base URL.

```powershell
$env:PORT = '0'
$env:CANVAS_VAULT_DIR = Join-Path $verifyRoot 'legacy'
$env:CANVAS_WORKSPACES_DIR = Join-Path $verifyRoot 'storage'
$env:CODEX_HOME = Join-Path $verifyRoot 'codex'
$env:CANVAS_CODEX_BIN = Join-Path $verifyRoot 'no-cli'
pnpm start
```

The static server tests in `server/static-files.test.js` use temporary files. They cover HTML and asset cache headers, rejected paths, full MP4 playback requests, byte ranges, invalid ranges and body-free HEAD responses. To check the animated theme manually, select **Аниме**, pause the clip, resume it and switch tabs. The clip should keep its position when paused and stop when the page is hidden.

On macOS, check the Swift launcher in an empty temporary directory after building.

```sh
ORBIWISE_APP_DIR="$scratch/Applications" ./macos/install-launcher.sh
codesign --verify --strict "$scratch/Applications/Orbiwise.app"
plutil -lint "$scratch/Applications/Orbiwise.app/Contents/Info.plist"
```

These commands check packaging without launching another server or replacing your installed app.

On Windows, verify packaging in the disposable copy with the .NET 8 SDK. The installer reports the path to the packaged executable.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\windows\Install-Orbiwise.ps1 -InstallDirectory (Join-Path $verifyRoot 'launcher') -NoDesktopShortcut
```

For a native window check, use two disposable workspace folders. Open one, click **Новое окно** beside the current folder, and select the other workspace. Verify that both windows can be selected on the Windows taskbar and that selecting the same folder again activates its existing window. Close the first window and verify that the second board is still usable. Use **Выбрать другую папку…** to check that the folder picker opens in another window.

## Linked chat context

Run `node --test tests/chat-history-api.test.js tests/folder-context.test.js` in the disposable copy. The simulated CLI records the actual inputs. Check that unchanged sources stay out of subsequent prompts, edits update only the affected source, and disconnecting the last source sends one empty list. The tests also cover rejected turns, restarts, generated Markdown backlinks and image attachments.

## Codex permissions

Run `node --test tests/chat-speed.test.js tests/chat-steer-api.test.js` with the simulated CLI. The tests verify permission inheritance for new and resumed chats, the return from read-only planning, manual review and older CLI sandbox settings. They also check that the chat stream carries the requested paths and network access, and that accepting an additional permission grants it for one turn.

## Chat forks

Run the focused checks from the disposable copy. The HTTP test starts its own loopback server and a simulated Codex CLI. It needs no sign-in.

```sh
node --test tests/chat-fork-api.test.js tests/chat-fork-board.test.js \
  tests/codex-fork.test.js tests/folder-layout.test.js tests/workspace-tabs.test.js
```

The checks cover opening a chat with deferred history, copying its attachments and incoming links, and continuing only the new thread. They also cover a concurrent folder refresh, a busy chat, rollback after a failed write, and restoring split panes and pinned tabs.

To check the interface without a live CLI, start the temporary server above and open its `/?workspace=default` page in a fresh browser profile.

1. Create an empty chat card and select **Разветвить чат**. On a collapsed card, hover over the title or tab into its controls first. Look for a second card in the same folder, clear of the original.
2. Open the original in a tab, type a draft and select **Разветвить**. Check that the copy opens beside it with an empty composer. The original should still contain the draft.
3. Fork the copy from the second pane. Check that the new tab opens in the first pane and the earlier tab is still available. Reload the page and check that both panes return.

## Chat follow-ups

Run `node --test tests/chat-steer-api.test.js` and `node scripts/check-chat-followups.mjs` with the disposable Codex fixture. The browser starts a turn from the canvas and uses `Enter` to steer it from a tab. A rejected request leaves the draft in the composer. The check queues three messages with `Ctrl+Enter`, removes the middle one and verifies delivery order against both the CLI log and the saved conversation.

The browser fixture also verifies the **Открыть в Codex** link for the current thread. On Windows it intercepts the scoped handoff request, so the test leaves the installed desktop app idle.

## Browser

After building, run `pnpm test:browser` with Google Chrome, Poppler and LibreOffice installed. The PowerPoint fixture uses `python.exe` on Windows and `zip` on macOS and Linux. Playwright Core is a development dependency. Most checks serve local fixtures to the browser. The full integration check runs a real loopback server and a simulated CLI, with temporary storage roots. It never needs a signed-in account.

```sh
pnpm test:browser
SHOTS="$scratch/screens" node scripts/check-orbiwise.mjs
node scripts/check-tables.mjs dist "$scratch/table.png"
```

The integration check (`node scripts/check-orbiwise.mjs`) covers the scrollable theme menu, keyboard navigation and all registered themes. For **Титаны** and **Аниме · Клуб**, it verifies that the artwork loads and that animation pauses and resumes.

The same check exercises folder creation, dropping a connector on a card, link labels, Markdown links on disk, backlinks, navigation, split panes, the context picker, sending a message, reloading, drawing, graph navigation, disconnecting, export, renaming and creating the example. It verifies the exact sources passed to the CLI, deferred Codex history, automatic and manual chat titles, and explicit Markdown export of chat transcripts. The optional `SHOTS` directory receives screenshots of synthetic data.

The spreadsheet check (`node scripts/check-spreadsheets.mjs`) covers opening **Таблица** with `T`, XLSX creation and import, cell images, live formulas, range paste, fixed card geometry during inline editing, and draft transfer between the card and full tab. It verifies that creation adds the file and card while the canvas stays active, then opens the editor with the card button. It exercises preset and custom fills in the full tab toolbar, clearing colors, and retaining cell values, formulas and fills across save and reload. Committed edits autosave, edits made during an in-flight save use the returned file version, and undo and redo restore the exact saved workbook bytes. A file version conflict preserves the newer workbook and the local draft. The refresh confirmation pauses autosave, and **Сбросить и обновить** discards the pending edits.

The formatting fixture checks font styles, fills and hidden gridlines in the card preview and both editors. The editors also preserve alignment, wrapped text and authored bottom borders. A long label extends across an empty cell and stops before the next value. The shortcut check distinguishes `T` on the canvas from typing in a cell and using `Ctrl+T` to open the tab picker.

For focused XLSX verification, run `node --test server/xlsx.test.js tests/spreadsheet-api.test.js tests/xlsx-context.test.js`. The worker and API tests cover Excel cell images, original styles and formulas, fill serialization, scoped files and versioned restoration. The chat context tests check the source path, worksheet names, formulas and A1:H8 sample, along with previews after saves or external changes.

The resize checks drag a column header in a tab and a row header in the inline editor. They verify the grid sizes after saving and reloading, and confirm that the resized dimensions are in the XLSX file. The worker tests cover imported column spans and preserve hidden, grouping and style attributes when a span is split.

The session check (`node scripts/check-session.mjs`) restarts the browser with a disposable profile and synthetic folders. It checks automatic reopening, direct links, explicit closure, missing folders, canvas and graph cameras, late chat synchronization, split panes, pins, draft text, image attachments and chat settings. The reading check (`node scripts/check-reading-positions.mjs`) covers Markdown, deferred chat history and focus across a split. Both accept `BROWSER=webkit`.

The drawing check covers each tool, a fast eraser gesture, constrained shapes, width and color changes, undo and redo, panning, zoom and reload. It checks both the saved data and canvas pixels. The graph check verifies background routing, selection, node and folder dragging, position reset, and fitting the graph with physical `0`.

The canvas title check (`node scripts/check-canvas-titles.mjs`) measures the on-screen text at several zoom levels. It checks palette and HEX colors, the default label on a nested card, color changes and resets while zoomed out, and card selection from an overview title.

The folder menu check (`node scripts/check-folder-menu.mjs`) verifies the main board section, indentation in the startup picker, lazy discovery of unopened nested folders, and a single registration request when opening a folder on its own canvas. It checks Back navigation, duplicate prevention, hiding and restoring folders across reloads, and cancellation of the Trash confirmation. The **Новое окно** check verifies the header button placement, focus restoration on Escape, and the absence of the old action in the folder's **…** menu. It opens registered boards, newly discovered folders and the folder picker in separate pages, then checks that the original board, remembered workspace and pins are preserved. It also checks that different theme choices persist independently when workspaces are reopened. Run `node --test tests/nested-workspaces.test.js tests/workspace-menu.test.js` for catalog ancestry, folder discovery without creating a layout, path validation and registration across server restarts. Run `node --test tests/appearance.test.js` for scoped theme and motion settings and the legacy fallback.

The floating pin check (`node scripts/check-pinned-item.mjs`) verifies the toolbar's **Закрепить** tool, the physical F key, Escape cancellation and the upper-left default position. It pins two notes with the same name from different folders. Both stay pinned to their sources across reload and workspace changes. The dragged panel keeps its position, and the list brings a selected panel to the front. Unpinning one leaves the other intact. The check covers original-card navigation, tab toolbar pinning, older saved single pins, the earlier API fallback and archived chat images. Both layouts and note files retain their original contents. The scoped node API tests in `tests/workspace-start.test.js` check workspace isolation and confirm that reading a node leaves an unopened layout absent.

The web link check (`node scripts/check-web-links.mjs`) verifies URL paste on the canvas, plain text paste inside Markdown, manual creation from **Ссылка**, and title, description and cover display. It checks YouTube video cards, the Google Docs fallback, manual titles, original URLs, JSON Canvas export and removal. Browser fixtures serve the preview and destination locally. Run `node --test server/link-preview.test.js tests/web-link-board.test.js` to check HTML metadata, YouTube oEmbed, raster images, DNS and redirect validation, saved URL cards and linked chat context.

The canvas removal check verifies Delete, Backspace, toolbar and context menu actions, cancellation, hiding and restoring cards, closing deleted tabs and retrying after a partial failure. It covers chat transcripts, unopened chats, unsent drafts and mixed selections. It checks that an unrelated file can be removed during a turn and that a reply arriving before the delete response stays in the chat. A temporary workspace registry moves files to a test directory in place of the system Trash. Run `node --test server/card-removal.test.js tests/chat-steer-api.test.js` for protection of direct and nested sources, including after disconnection, and rollback across related boards.

The [quick chat checks](#quick-chat-placement) use a temporary server, two workspaces and a simulated CLI. They cover keyboard and toolbar placement, saved bindings, split panes, drafts and the model settings sent to Codex.

The folder creation check (`node scripts/check-folder-creation.mjs`) uses the board writer in a temporary directory. It verifies the sidebar context menu in empty, populated and narrow layouts, including vertical guides at successive expanded levels. It checks keyboard access, cancellation, nested paths on disk, placement, focus and reload. Pressing **6** activates folder placement, Escape cancels it, and clicking the canvas places the new frame. A click inside a frame selects the deepest enclosing frame. The test persists larger and smaller dimensions using the resize handles, checks controls on a card inside the frame and verifies double-click navigation in a narrow layout. It also drags an image by its preview into and out of a folder and checks the file path, card ID and folder tree.

The Markdown creation check (`node scripts/check-markdown-creation.mjs`) covers placement at reduced zoom, imported notes, toolbar order, **5** for Markdown and physical **N** for a sticky note with a Russian keyboard layout. It verifies the preselected filename suggestion, names with and without `.md`, and placement in the chosen folder after Enter or **Создать**. Invalid names and cancellation leave the filesystem and canvas untouched. It also checks inline geometry, autosave, moving an unsaved draft to a tab, and actual file renaming from a card. Renaming preserves file bytes, the H1, the open editor and the canvas node, updates generated links, and keeps a synchronized `.markdown` file in the same folder after a rescan.

The same Markdown check verifies `<mark>` highlights in the editor and automatic collapse on outside clicks, focus changes, tab switches and window blur. Moving the pointer alone or using the editor toolbar keeps the note open. A simulated write conflict leaves the file unchanged, preserves focus on the new target and allows the user to reopen and save the draft.

Run `node --test tests/chat-markup.test.js` and `node scripts/check-chat-markup.mjs` to verify that standalone Codex browser-control lines stay out of assistant replies and inline previews. User messages and literal examples in code remain readable. A collapsed card wraps a long title without showing a message preview or status row. Hover and keyboard focus both reveal its controls.

The same browser check renders a synthetic reply in a narrow tab. It checks highlights, inline and display math, literal code, unsupported TeX, scroll position and a chart that loads only on click. It also checks that the chart can handle input without access to the parent document. The HTTP tests in `tests/chat-visualization-api.test.js` cover path restrictions, file limits and response headers using temporary folders.

The table check uses 50 rows and five columns. It verifies column alignment, nested formatting, empty cells, literal pipes, navigation in a narrow pane, raw Markdown, insertion, undo, redo, autosave and reload. It also checks that a plain click edits a link and a modified click opens a linked note or a separate web tab. The script intercepts the external URL locally. The second argument is an optional screenshot path.

For WebKit, install the Playwright browser in the scratch directory and run the compatible checks. The large graph performance check requires Chrome's DevTools Protocol. The integration check also opens a small graph in WebKit.

```sh
export PLAYWRIGHT_BROWSERS_PATH="$scratch/browsers"
pnpm exec playwright-core install webkit
for script in scripts/check-*.mjs; do
  [ "$script" = scripts/check-graph.mjs ] || BROWSER=webkit node "$script" || exit 1
done
```

## Website tabs

Run `node --test tests/workspace-tabs.test.js` to check address normalization and restoration of website tabs independently of board nodes. After building, run `node scripts/check-web-tabs.mjs`. Local fixtures verify the tab picker, rejected addresses, canvas actions, sandboxed frames, switching without losing page state, split panes, reopening and restoration. A simulated WebView2 host checks positioning, menu visibility, navigation, address and title changes, shortcuts and cleanup.

For a Windows desktop check, open two local test sites on separate ports in a disposable workspace. Enter one address in **+**, split the tab and open the other in the left pane. Follow a link, use Back and verify the address. Switch to the canvas and back to check form state. Check that the tab picker and floating panels remain usable over the site. Close both tabs and reopen one with Ctrl+Shift+T.

## Chat writer status

On Windows, `node --test server/writer-locks.test.js` uses real byte-range locks in a temporary directory. It verifies detection and release, stale files, archived chats and writers owned by Orbiwise. The workspace API check in `tests/workspace-start.test.js` also verifies that polling does not start Codex.

Run `node scripts/check-writer-locks.mjs` after building. The first rendered card should already show the yellow warning for an externally held thread. The fixture checks the Codex link on a small card, blocked sends, automatic recovery and a conflict that arrives after the initial check.

The fixture then simulates a missing status endpoint and reloads the workspace. **Чат был открыт в Codex** identifies the cached result. Dismissing it restores the send button and keeps the draft unsent. The test also covers a one-time snapshot and verifies that a fresh response clears a stale lock.

## Quick chat placement

Run these focused checks from the disposable build. The last command requires the WebKit installation described above.

```sh
node --test tests/chat-shortcuts.test.js tests/chat-defaults-api.test.js
node scripts/check-chat-shortcuts.mjs
BROWSER=webkit node scripts/check-chat-shortcuts.mjs
```

For a manual check, open a disposable workspace and use the [default shortcuts](../README.md#quick-chats). Use `Ctrl` on Windows and `⌘` on macOS for quick chats.

| Action | Expected result |
| --- | --- |
| Select **Рука** and press 1 through 4 individually. Then press the physical V key in either keyboard layout. | The digits leave the hand active. V selects the cursor. |
| Press 5 and cancel with Escape. Press the physical N key in either keyboard layout. | 5 arms Markdown placement. N arms sticky note placement. |
| Use quick chat 1, switch to quick chat 3 and cancel with Escape, V or the same shortcut again. | The highlighted model changes. No chat or transcript is created. |
| Zoom out, use quick chat 2 and click inside a nested folder. | One Sol Ultra card appears under the pointer. The message field has focus, the zoom stays the same and the chat belongs to the inner folder. |
| Repeat the placement from a chat tab that has an unsent draft. | A separate card appears on the canvas. Returning to the original tab restores its draft. |
| Assign quick chat 4 to **Создать и привязать**, place a chat, reload and use the same shortcut again. | The same chat opens in a tab. No duplicate is created. |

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
