# Orbiwise

Orbiwise is a local visual workspace for Codex chats, Markdown, drawing, XLSX workbooks and slide presentations. It supports nested folder frames, separate boards, sticky notes, images, split panes, links, backlinks and a relationship graph. The UI uses Russian strings. The public documentation is in English. See [README.md](README.md) for user-facing instructions and screenshots.

## Code map

| Area | Entry points |
| --- | --- |
| Canvas, cards, and folder tree | `src/App.jsx`, `src/CanvasNodes.jsx`, `src/MediaNodes.jsx`, `src/Inspector.jsx`, `server/folder-layout.js` |
| Spreadsheets | `src/Spreadsheet.jsx` renders cards. `src/SpreadsheetDialog.jsx` handles creation and import. `src/SpreadsheetTab.jsx`, `src/SheetGrid.jsx`, `src/sheet-grid.js` and `src/spreadsheet-store.js` handle the virtualized grid, clipboard, drafts and saves. `server/spreadsheets.js` uses `server/xlsx.js` to run `server/xlsx-worker.py` in isolation. |
| Presentations | `src/presentations.js` identifies PPTX, PPT, ODP and PDF cards. `src/Presentation.jsx` shares the current slide between the card, tab and full-screen viewer. `server/presentation-renderer.js` converts locally and caches versioned pages. |
| Drawing | `src/DrawingLayer.jsx` and `src/drawing.js` handle pointers, cached paths, undo and incremental writes to `server/drawing.js`. |
| Connectors | `src/ConnectionHandles.jsx`, `src/ConnectionPreview.jsx` and `src/connections.js` handle dragging, two clicks and context direction. `server/canvas-links.js` writes relative links and chat references to Markdown. |
| Element colors | `src/CanvasColorPalette.jsx` is shared by the selection and context menu. `src/canvas-colors.js` defines JSON Canvas colors and validates them for the UI and server. |
| Card removal | `src/canvas-removal.js` defines eligibility and keyboard handling. `src/RemoveCardsDialog.jsx` confirms the action. `server/board.js` stores visibility and `server/workspaces.js` updates affected boards when a file moves to the Trash. |
| Workspace switching and tabs | `src/main.jsx` shows `src/WorkspaceStart.jsx` or loads the selected folder. The start screen and `src/WorkspaceSwitcher.jsx` share `src/useFolderActions.jsx`. `src/WorkspacePanes.jsx` resolves tab types and shortcuts. `src/WorkspaceView.jsx` renders strips and panes. `src/workspace-tabs.js` handles layout changes and restoration. |
| Chat cards and tabs | `src/ChatPanel.jsx` shares the transcript, composer and run controls across both views. `src/ChatContext.jsx` manages linked sources. `src/App.jsx` owns drafts and active runs. `src/workspace-tabs.js` opens forked chats in adjacent panes. |
| Quick chats | `src/ChatShortcuts.jsx` renders four buttons and settings. `src/chat-shortcuts.js` stores workspace-specific bindings in local storage. `src/WorkspacePanes.jsx` routes Command+1–4 and Command+comma. `server/chat-options.js` validates chat creation defaults. |
| Markdown and note links | `src/MarkdownEditor.jsx` and `src/MarkdownInput.jsx` use CodeMirror. `src/live-markdown.js` handles link activation and `src/markdown-tables.js` handles editable tables. `src/note-links.js` and `server/markdown-links.js` index links and backlinks. The index and card preview use `src/note-preview.js` to extract the first top-level H1. |
| Relationship graph | `src/GraphView.jsx` renders the graph. `src/graph-layout.js` positions nodes and folder groups. `src/graph-routing.js` routes edges from the displayed positions. Large graphs use `src/graph-routing.worker.js` and `src/graph-paths.js` for batched paths. |
| HTTP and storage | `server/index.js` routes API requests. `server/static-files.js` streams the build, handles MP4 byte ranges and caches versioned Vite assets. `server/board.js` owns board mutations and file operations. `server/workspaces.js` owns workspace discovery and creation. |
| Codex integration | `server/codex.js` starts the signed-in Codex CLI app server over stdio. `server/chat-context.js` assembles sources connected to a chat. The Node API streams chat events as NDJSON to `src/board.js`. |
| macOS launcher | `macos/launcher.swift` embeds the web UI in WKWebView and manages the user LaunchAgent. `macos/install-launcher.sh` installs the app under `~/Applications`. |
| Windows launcher | `windows/WorkspaceWindow.cs` embeds the web UI in WebView2. `windows/Install-Orbiwise.ps1` builds the app and creates a desktop shortcut. `windows/Start-Orbiwise.ps1` starts the local server for the selected checkout. |

The frontend uses React, React Flow, and Vite. The server uses Node.js ES modules.

## Storage and behavior

- Quick chat shortcuts and buttons use the same placement mode in `src/App.jsx`. Command+1–3 choose a model from `src/chat-presets.js`, then a canvas click creates the chat in its enclosing folder. Command+4 starts empty. Existing chat bindings open a tab. Escape, V or repeating the selected shortcut cancels placement without creating files. Keep the physical V key available in both English and Russian keyboard layouts.
- `src/chat-shortcuts.js` reads legacy arrays and version 2 settings. Older automatic pins that match the original model, effort and generated root chat name become placement presets. Preserve explicitly saved version 2 bindings and the original chat files when changing defaults.
- The root URL resumes the last successfully opened folder in this profile. A direct workspace link takes precedence. The first launch, `/?picker`, an explicitly closed folder and a missing registration show the picker. Always check the catalog before loading a board and only consume drafts after the board loads. Newly created folders and registrations live under `canvas-workspace-boards/` by default. `canvas-workspace/` is the legacy folder for `?workspace=default` links. Override the legacy and storage roots with `CANVAS_VAULT_DIR` and `CANVAS_WORKSPACES_DIR`. Use separate, non-nested roots.
- Each opened folder saves layout and cards in its own `.codex-canvas.json`. Newly created folders have a `.codex-canvas-workspace.json` marker. Existing folders are registered under `.projects/` in the workspace storage root.
- Flush changed Markdown sources before saving connectors. `PUT /edges` and other mutations can return `changedMarkdown` IDs. Reload clean editors and preserve dirty drafts. Keep generated link ownership private to the board. Never write these links to a transcript.
- Spreadsheet cards retain `kind: file` and support local XLSX only. Scoped `POST /spreadsheets` accepts JSON for a new workbook and binary data for an imported copy. Use `GET /spreadsheets/:id` to load and `PUT /spreadsheets/:id` with `{ version, changes }` to save. Recheck the version, path and file identity before replacing the file. The worker preserves formulas and cached results without running formulas.
- Use `?preview=1` for saved cells in A1:H8 per worksheet. Direct XLSX connections use that sample in chat context. The card can show pending edits from an open tab. Keep drafts in the document store with session storage for reload recovery. Check dirty workbooks before tab closure, folder switches or removal. Save the last sheet and cell through `src/view-state.js`.
- Check the workbook path and current file digest before using a cached sample. Cache only bounded previews in memory. Validate the entire staged workbook and check the version again before replacing the original.
- Presentation cards retain `kind: file`. Send binary uploads to scoped `POST /presentations`. Use `GET /presentations/:id` for the page count and version and `GET /presentations/:id/:page?v=…` for a 1-based slide PNG. Add `preview=1` for small images. Only resolve paths via the board. Preserve original bytes and avoid persisting rendered data in workspaces.
- Drawings use the scoped `GET` and `PATCH /drawing` endpoints. Save strokes in `.orbiwise-drawing.json` and omit them from JSON Canvas exports.
- Folder synchronization places visible subfolders in nested frames and files inside their parent folder. Codex thread cards follow their working directories and load their transcripts when needed.
- Cards with `hidden: true` remain in the board's node list for sync, tabs and restoration from the folder tree. Exclude them from canvas views, exported boards and linked frame context. Delete and Backspace request removal by default. Keep the explicit hide command separate. File deletion uses the workspace registry and macOS Trash. Use a mocked move operation in tests.
- `PATCH /nodes/visibility` accepts `{ ids, hidden }` within the workspace API. Hiding drops incident edges. `DELETE /nodes/:id/file` requires the confirmed relative `path`. Keep this separate from folder deletion and workspace link removal. Restore affected layouts if the Trash operation fails.
- `DELETE /chat/:id` requires the confirmed `path`, `artifactPath` and `threadId` with explicit nulls for missing fields. Only move local chat files. Preserve Codex history and skip the workspace's private `removedThreadIds` during sync.
- Tab layouts, pins and recent closures are stored per workspace in local storage. `src/canvas-session.js` validates the saved view against visible nodes. `src/viewport-session.js` tracks camera transforms without rerendering the workspace. Skip automatic fitting for restored views, including late arrivals from chat sync and drawing loads. `src/view-state.js` stores per-item reading positions and display options. `src/workspace-session.js` keeps drafts, chat settings and attachment bytes in IndexedDB across restarts. An archived chat's tab shows its Markdown summary under the same node ID.
- `POST /chat/:id/fork` accepts `{}` within the workspace API. It returns the new node, copied incoming edges, expanded frames and, if history was loaded, the updated source. The Codex fork has a separate thread ID and shares the working folder. Empty local chats need no Codex call. The board owns copies of sent attachments.
- The relationship graph combines canvas edges and Markdown links. Graph positions are stored in browser local storage, with separate positions for grouped and ungrouped views.
- Route board-specific requests through `src/workspace-api.js`. Requests for selected folders use `/api/workspaces/:id/…`. Unscoped board routes are for legacy clients and can initialize the old folder. Health checks and listing workspaces must stay read-only.
- Codex stores conversation history. The board loads it on demand and keeps it in memory. `POST /chat/:id/export` accepts `{}` and writes a Markdown snapshot only when requested. Preserve older transcript files and history fallback data.
- Markdown saves include a file version to detect concurrent edits. Archiving explicitly writes a summary in the chat's folder and can move existing local transcript files and attachments into `chat_archive/`.
- Use temporary workspace folders for tests that change files and for demo screenshots. Keep local board and Codex session data out of commits.

## Build and verify

Use Node.js 24+ and pnpm. XLSX support and its tests require Python 3.9+ with the standard library. The test fixtures invoke `python3` on `PATH`.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm start
```

`pnpm start` serves `dist/` and the API on loopback port 4322 by default. For hot reload, run `pnpm dev` alongside that server and open `http://127.0.0.1:5174`. Vite proxies `/api` to port 4322. A live Codex chat needs a signed-in Codex CLI. Set `CANVAS_CODEX_BIN` if it is outside `PATH`.

Use `pnpm build` as the baseline check. The server reads `dist/` on each request. When testing alongside a running launcher, follow [Verification](docs/verification.md) to use a disposable checkout. A smoke test can run with `PORT=0`, `CANVAS_VAULT_DIR` and `CANVAS_WORKSPACES_DIR` pointing to separate temporary folders. Query `/api/health`, `/api/workspaces` and `/api/board` on the printed port. The last route can initialize the legacy board.

Run `pnpm test:browser` against the build with Chrome, Python, Poppler, LibreOffice and `zip` installed. For a focused XLSX check, run `node scripts/check-spreadsheets.mjs`. Use `pnpm bench` for performance checks. The browser scripts simulate Codex requests.

The macOS launcher requires macOS 13+ and Xcode Command Line Tools. The installer stores absolute paths and installs under `~/Applications` by default. Keep generated app bundles and workspace data out of source control. See [macOS app](README.md#macos-app) for configuration and service restarts.
