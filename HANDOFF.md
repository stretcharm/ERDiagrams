# Handoff: `testing/ui-review` branch (22 December 2026)

## State

- **Branch to test:** `testing/ui-review`, cut from `main` at `582e6d6`. A PR into `main` is open; nothing has been merged into `main`.
- **Where it came from:** a UI review of `main` that raised #196–#213. #219 was found while fixing them.
- **Shipped and closed** (each through a PR into `testing/ui-review`):

| Issue | What                                                                        | PR   |
| ----- | --------------------------------------------------------------------------- | ---- |
| #196  | Editing YAML in the editor no longer moves existing tables                  | #214 |
| #197  | Tabbing to an off-screen table pans to it instead of scrolling the canvas   | #215 |
| #199  | A file's display settings apply to that diagram only                        | #216 |
| #201  | Table positions saved in the YAML (`layout:` block) and in share links      | #217 |
| #202  | Several saved diagrams ("My diagrams") instead of one                       | #218 |
| #219  | Diagram edits work on CRLF files while the YAML editor is open              | #220 |
| #198  | PNG export: whole diagram, fixed size, 1x/2x/4x, optional transparency      | #221 |
| #203  | In-app table editor and dialogs; no `window.prompt` / `window.confirm` left | #222 |

- **Checks:** `npm run validate` passes (lint, Prettier, 808 Jest tests) and the GitHub `Validate` job is green on every PR. Each change was also checked in the browser, mostly with scripted events, in one Chromium-based browser.
- **Not tested:** other browsers, a real touch device, a screen reader. The join path and schema compare panels weren't part of the review.

## What changes for users

- **Saved files gain a `layout:` block.** The first Ctrl+S on an opened file adds table positions to it. **Settings → Include table positions when saving and sharing** turns that off.
- **Opening or importing adds a diagram** instead of replacing the current one. Only a sample whose YAML is unchanged is replaced, even if its tables were moved. `?src=` links no longer ask first.
- **Export file names** follow the diagram's name instead of `schema.*` and `er-diagram.*`.
- **PNG images** have no table shadows (html2canvas misplaces them on images over 10000px).

## Browser storage

| Key                   | Holds                                                                |
| --------------------- | -------------------------------------------------------------------- |
| `er-diagram-settings` | Settings, the user's own display preferences, id of the open diagram |
| `er-diagram-library`  | List of saved diagrams: id, name, last edited                        |
| `er-diagram-doc-<id>` | One diagram: YAML, positions, zoom, pan, collapsed groups            |

- The old single diagram becomes "My diagram" on first load. Its old copy is dropped only after the new one is stored.
- **Rolling back:** the previous version doesn't read the new keys, so it would open with the sample. The diagrams stay in storage for the new version to find again.
- The same diagram open in two tabs: the last save wins.

## Manual test checklist

1. **Migration:** open the branch in a browser that already has a saved diagram, on the same address and port (each has its own storage). It should appear as "My diagram" with its positions.
2. **My diagrams:** open two files, switch between them, rename, duplicate, delete, reload. Positions and zoom should stay with each diagram, and undo should never cross from one to another.
3. **Layout travels:** move tables, Copy Link, open it in a private window. Same arrangement.
4. **YAML editor:** move a table, then edit a description, add a table and rename one in the YAML. Nothing else should move.
5. **Table editor:** ✎ on a table: rename it, change types and flags, add, remove and reorder columns, set and clear a foreign key. Then one Ctrl+Z. Check that YAML comments survive.
6. **Real file:** Open file…, edit, Ctrl+S, and look at the diff of the file on disk.
7. **PNG:** export at two zoom levels (same size expected), in a light theme, and with a transparent background. Try `samples/musicbrainz`: about 30 seconds in the test browser.
8. **Keyboard:** Tab through the tables at 100% zoom, then Fit. The whole diagram should be visible.
9. **Safari and Firefox:** PNG export and Open file… most of all.

## Known gaps

- **Table editor:** composite foreign keys and indexes can only be edited in the YAML.
- **Inline YAML** (`{ name: id, type: INT }`, or a group written that way) can't always be patched in place. The file is then rewritten without its comments, with a warning.
- **YAML editor edits still leave focus mode** (as before).
- **Display settings changed by an earlier file** can't be told apart from chosen ones, so they carry over once and need resetting in Settings.
- **Very large PNGs** are scaled down to fit the browser's canvas limits, with a message.
- `app.js` has no unit tests; its behaviour was only checked in the browser.

Carried over from the 25 October handoff (never committed) and not looked at again:

- `js/join-path.js` ignores composite foreign keys.
- Migrations: dropping a column that has a foreign key doesn't drop the constraint first, so the script fails on MySQL and SQL Server.
- MySQL function defaults other than `CURRENT_TIMESTAMP` are exported without the parentheses MySQL 8 needs.
- An inline `KEY` with a quoted name containing a space is imported as a column called "KEY".
- `npm run lint` only checks `js/`, not `tests/`.

## Next

1. Test, then merge the PR into `main` with a merge commit, which keeps the per-issue history. The repo has a `vercel.json`, so check whether merging publishes the app.
2. **Header and menu together:** #200 (header takes 300px or more at 1024px and below), #207 (menu, undo/redo buttons), #211 (notifications cover the header, two toasts per import). #200 is slightly worse now, as the diagram name button was added to the header.
3. **Large schemas:** #205 (table list sidebar), #206 (readable zoomed-out view).
4. **Then:** #204 (YAML editor), #208 (clickable relationships), #209 (crow's foot), #210 (keyboard), #212 (in-app help), #213 (start screen).

#204 needs a decision first: whether to vendor a prebuilt CodeMirror bundle, as was done for `vendor/elkjs`.

## Working on it

- **Worktree:** `K:\Development\ERDiagrams-wt\issue-196`, local branch `ui/next`. It has its own `node_modules`. Each issue is pushed as `issue/N` and merged by PR.
- **The main checkout** (`K:\Development\ERDiagrams`) is behind `origin/main` and has an uncommitted `HANDOFF.md` (the 25 October version). Git will refuse to pull over it: commit, stash or discard it first.
- **Cache-busting:** bump `?v=` in every importer, `new Worker(...)` and `index.html`; `tests/cache-busting.test.js` checks it. In merge conflicts resolve these hunk by hunk, never with `git checkout --theirs/--ours`.
- **html2canvas** can't parse `color-mix()`. Anything drawn on the canvas that uses it needs a plain colour in `_prepareCloneForPNG()` in `js/export.js`, or PNG export fails.
