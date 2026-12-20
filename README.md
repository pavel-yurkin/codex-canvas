# Codex Canvas

A local visual workspace for Codex chats and Markdown notes.

## Canvases and chats

![A product launch canvas with nested folders, Markdown cards, sticky notes, and a Codex chat card](docs/images/canvas.png)

- Give each canvas its own folder, file tree, tabs, and graph. Nested frames become subfolders.
- Chat with Codex in a card. Choose a model and reasoning level, attach images, and work from the card's folder.
- Archive a chat to create a Markdown summary in its folder and move the full transcript and attachments to `chat_archive/`.
- Add color-coded sticky notes, paste images, and draw connections between cards.

On the canvas, `1` selects the cursor. Press `2` for Astra Ultra, `3` for Sol Ultra, `4` for Sol High, or `5` for a sticky note, then click to place the card.

## Markdown and links

![A Markdown note with backlinks open beside the canvas](docs/images/markdown.png)

Edit Markdown with live formatting, tabs, and resizable split panes. Type `[[` to find and link a note, then Cmd/Ctrl-click a link to open it. Backlinks list the files that reference the current note.

![A connection graph grouping product launch notes by folder](docs/images/graph.png)

Explore card connections and Markdown links in a draggable graph, with optional folder grouping. To open a board in Obsidian, export its `.canvas` file and place it in the board's folder.

## Run locally

Requires Node.js 24+, pnpm, and a signed-in Codex CLI.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open [127.0.0.1:4321](http://127.0.0.1:4321).

On macOS 13+, install Xcode Command Line Tools and run `./macos/install-launcher.sh`. Open **Codex Canvas** from `~/Applications` to start the server and open the board in its own window.

## Local files

The first board lives in `canvas-workspace/`. Additional boards live in `canvas-workspace-boards/`. Set `CANVAS_VAULT_DIR` or `CANVAS_WORKSPACES_DIR` when starting the server to use a different location.
