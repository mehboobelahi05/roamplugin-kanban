# Kanban Board for Roam Research

Turn any block into a Kanban board. Columns and cards are ordinary Roam blocks, so your board stays in your graph and shows up in the outline too.

## Features

- **Create Kanban** command (Cmd+P): converts the current block into a board with four columns: Backlog, Todo, Doing, Done.
- **Board view**: columns with cards. Drag cards between columns or reorder them. Click a card to open its block.
- **Overview view**: total count, completion percentage, column counts, and a grid of boxes, one per block.
- **View switcher** at the top of each board: Board | Overview.
- **Light theme** by default.
- Multiple boards per graph. Any block containing `#kanban` is a board.

## Install

1. Put this folder in a public GitHub repository.
2. Edit `package.json`: set `authorName`, `authorUrl`, and the repository details.
3. Submit the repository to Roam Depot. Roam Depot installs extensions from GitHub, so after approval users can install it from the Roam Depot tab in settings.

## Use

1. Click into any block and press Cmd+P, then run **Create Kanban**.
2. The block becomes `<your text> #kanban` and gets four child blocks as columns.
3. Click **+ New task** in a column to add a card. The new block opens so you can type its title.
4. Drag cards between columns. Each drop moves the underlying block.
5. Switch to **Overview** for the dashboard.

## Settings

Open Roam Settings > Kanban Board to change the default column names used by Create Kanban. Existing boards keep their own columns. Columns are the children of the board block, so you can also rename, add, or remove them directly in the outline.

## Notes

- The data is entirely in Roam blocks. Nothing is stored elsewhere.
- Card children (nested blocks) are kept in the outline but not shown on the board.
- The board uses Roam's current DOM class names (`roam-block-container`, `rm-block-main`, `rm-block-children`). If a future Roam update changes them, the selectors in `index.js` are the only place to adjust.
- Dragging inside the board is handled by the plugin. Dropping a card at the end of a column is the same as dropping it just below the last card.
