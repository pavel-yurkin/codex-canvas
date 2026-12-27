# Orbis

Orbis is a local visual workspace for chatting with Codex in cards or tabs and editing Markdown. It also supports nested folder frames, separate boards, sticky notes, images, split panes, links, backlinks, and a connection graph. The UI uses Russian strings. The public documentation is in English. See [README.md](README.md) for user-facing instructions and screenshots.

## Code map

| Area | Entry points |
| --- | --- |
| Canvas, cards, and folder tree | `src/App.jsx`, `src/CanvasNodes.jsx`, `src/MediaNodes.jsx`, `src/Inspector.jsx`, `server/folder-layout.js` |
| Element colors | `src/CanvasColorPalette.jsx` is shared by the selection and context menu. `src/canvas-colors.js` defines JSON Canvas colors and validates them for the UI and server. |
| Card removal | `src/canvas-removal.js` defines eligibility and keyboard handling. `src/RemoveCardsDialog.jsx` confirms the action. `server/board.js` stores visibility and `server/workspaces.js` updates affected boards when a file moves to the Trash. |
| Workspace switching and tabs | `src/main.jsx` shows `src/WorkspaceStart.jsx` or loads the selected folder. The start screen and `src/WorkspaceSwitcher.jsx` share `src/useFolderActions.jsx`. `src/WorkspacePanes.jsx` resolves tab types and shortcuts. `src/WorkspaceView.jsx` renders strips and panes. `src/workspace-tabs.js` handles layout changes and restoration. |
| Chat cards and tabs | `src/ChatPanel.jsx` shares the transcript, composer and run controls across both views. `src/App.jsx` owns drafts and active runs. `src/workspace-tabs.js` opens forked chats in adjacent panes. |
| Markdown and note links | `src/MarkdownEditor.jsx` and `src/MarkdownInput.jsx` use CodeMirror. `src/live-markdown.js` handles link activation and `src/markdown-tables.js` handles editable tables. `src/note-links.js` and `server/markdown-links.js` index links and backlinks. The index and card preview use `src/note-preview.js` to extract the first top-level H1. |
| Relationship graph | `src/GraphView.jsx` renders the graph. `src/graph-layout.js` positions nodes and folder groups. `src/graph-routing.js` routes edges from the displayed positions. |
| HTTP and storage | `server/index.js` serves the build and the API. `server/board.js` owns board mutations and file operations. `server/workspaces.js` owns workspace discovery and creation. |
| Codex integration | `server/codex.js` starts the signed-in Codex CLI app server over stdio. `server/chat-context.js` assembles sources connected to a chat. The Node API streams chat events as NDJSON to `src/board.js`. |
| macOS launcher | `macos/launcher.swift` embeds the web UI in WKWebView and manages the user LaunchAgent. `macos/install-launcher.sh` installs the app under `~/Applications`. |

The frontend uses React, React Flow, and Vite. The server uses Node.js ES modules.

## Storage and behavior

- The root URL shows the folder picker. Only load a board and restore its session after a valid workspace is selected. Newly created folders and registrations live under `canvas-workspace-boards/` by default. `canvas-workspace/` is the legacy folder for explicit `?workspace=default` links. Override the legacy and storage roots with `CANVAS_VAULT_DIR` and `CANVAS_WORKSPACES_DIR`. Use separate, non-nested roots.
- Each opened folder saves layout and cards in its own `.codex-canvas.json`. Newly created folders have a `.codex-canvas-workspace.json` marker. Existing folders are registered under `.projects/` in the workspace storage root.
- Folder synchronization places visible subfolders in nested frames and files inside their parent folder. Codex thread cards follow their working directories and load their transcripts when needed.
- Cards with `hidden: true` remain in the board's node list for sync, tabs and restoration from the folder tree. Exclude them from canvas views, exported boards and linked frame context. File deletion uses the workspace registry and macOS Trash. Use a mocked move operation in tests.
- `PATCH /nodes/visibility` accepts `{ ids, hidden }` within the workspace API. Hiding drops incident edges. `DELETE /nodes/:id/file` requires the confirmed relative `path`. Keep this separate from folder deletion and workspace link removal. Restore affected layouts if the Trash operation fails.
- Tab layouts, pins and recent closures are stored per workspace in local storage. `src/workspace-session.js` uses IndexedDB to carry drafts and attachments across folder switches. An archived chat's tab shows its Markdown summary under the same node ID.
- `POST /chat/:id/fork` accepts `{}` within the workspace API. It returns the new node, copied incoming edges, expanded frames and, if history was loaded, the updated source. The Codex fork has a separate thread ID and shares the working folder. Empty local chats need no Codex call. The board owns the new transcript and copies of sent attachments.
- The relationship graph combines canvas edges and Markdown links. Graph positions are stored in browser local storage, with separate positions for grouped and ungrouped views.
- Route board-specific requests through `src/workspace-api.js`. Requests for selected folders use `/api/workspaces/:id/…`. Unscoped board routes are for legacy clients and can initialize the old folder. Health checks and listing workspaces must stay read-only.
- Markdown saves include a file version to detect concurrent edits. Archiving writes a summary in the chat's folder and moves the transcript and attachments into `chat_archive/`.
- Use temporary workspace folders for tests that change files and for demo screenshots. Keep local board and Codex session data out of commits.

## Build and verify

Use Node.js 24+ and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm start
```

`pnpm start` serves `dist/` and the API on loopback port 4321 by default. For hot reload, run `pnpm dev` alongside that server. Vite proxies `/api` to port 4321. A live Codex chat needs a signed-in Codex CLI. Set `CANVAS_CODEX_BIN` if it is outside `PATH`.

Use `pnpm build` as the baseline check. For a server smoke test, run with `PORT=0` and temporary board roots, then query `/api/health`, `/api/board`, and `/api/workspaces` on the port printed at startup. These routes work without starting a Codex session.
