# Codex Canvas

Codex Canvas is a local visual workspace for chatting with Codex directly in canvas cards and editing Markdown. It also supports nested folder frames, separate boards, sticky notes, images, split panes, links, backlinks, and a connection graph. The UI uses Russian strings. The public documentation is in English. See [README.md](README.md) for user-facing instructions and screenshots.

## Code map

| Area | Entry points |
| --- | --- |
| Canvas, cards, and folder tree | `src/App.jsx`, `src/CanvasNodes.jsx`, `src/MediaNodes.jsx`, `src/Inspector.jsx` |
| Workspace switching and tabs | `src/WorkspaceSwitcher.jsx`, `src/WorkspaceView.jsx`, `src/workspace-tabs.js`, `src/workspace-session.js` |
| Markdown and graph | `src/MarkdownEditor.jsx` and `src/MarkdownInput.jsx` use CodeMirror. Check `src/note-links.js`, `server/markdown-links.js`, and `src/GraphView.jsx` for links, backlinks, and graph changes. |
| HTTP and storage | `server/index.js` serves the build and the API. `server/board.js` owns board mutations and file operations. `server/workspaces.js` owns workspace discovery and creation. |
| Codex integration | `server/codex.js` starts the signed-in Codex CLI app server over stdio. The Node API streams chat events as NDJSON to `src/board.js`. |
| macOS launcher | `macos/launcher.swift` embeds the web UI in WKWebView and manages the user LaunchAgent. `macos/install-launcher.sh` installs the app under `~/Applications`. |

The frontend uses React, React Flow, and Vite. The server uses Node.js ES modules.

## Storage and behavior

- The default board is in `canvas-workspace/`. Additional boards are in `canvas-workspace-boards/` by default. Override these roots with `CANVAS_VAULT_DIR` and `CANVAS_WORKSPACES_DIR`. Use separate, non-nested roots.
- Each board saves layout and cards in `.codex-canvas.json`. Additional boards have a `.codex-canvas-workspace.json` marker. Frames map to folders, and a chat uses its frame's folder as the working directory.
- Route board-specific requests through `src/workspace-api.js`. Requests for additional boards use `/api/workspaces/:id/…`. The unscoped board routes serve the default board.
- Markdown saves include a file version to detect concurrent edits. Archiving writes a summary in the chat's folder and moves the transcript and attachments into `chat_archive/`.
- Use temporary workspace folders for tests that change files and for demo screenshots. Keep local board and Codex session data out of commits.

## Build and verify

Use Node.js 24+ and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

`pnpm start` serves `dist/` and the API on loopback port 4321 by default. For hot reload, run `pnpm dev` alongside that server. Vite proxies `/api` to port 4321. A live Codex chat needs a signed-in Codex CLI. Set `CANVAS_CODEX_BIN` if it is outside `PATH`.

Use `pnpm build` as the baseline check. For a server smoke test, run with `PORT=0` and temporary board roots, then query `/api/health`, `/api/board`, and `/api/workspaces` on the port printed at startup. These routes work without starting a Codex session.
