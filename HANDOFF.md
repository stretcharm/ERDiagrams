# Handoff: `testing/issues` branch (2 October 2026)

## State

- **Branch to test:** `testing/issues` at `1fd7f9f`. It contains every issue fix (PRs #92–#135) and everything on `main`, so `origin/main..origin/testing/issues` is 92 commits and `origin/testing/issues..origin/main` is 0.
- **Nothing is unmerged.** `feature/issue-24-tests` and `feature/issue-3-routing-grid` show as unmerged only because they were squash-merged as #33 and #34. Their changes are already in. Don't merge them again: that would bring back old code.
- **Worktrees:** all removed. `K:\Development\ERDiagrams-wt\issue-62` and `...\ungrouped-followup` are left as empty folders because a process still holds a lock on them; delete them by hand. The local `fix/*` branches still exist.
- **Checks:** `npm run validate` (lint + Prettier + 306 Jest tests + coverage thresholds) passes on a fresh Windows checkout. The GitHub Actions `Validate` workflow runs it on every PR and on pushes to `main`.
- **Open issues:** only #36 and #37, both layout enhancements. #58 and #68 were closed today; their fixes had already landed in #100 and #109.

## How to test

```bash
git fetch
git checkout testing/issues
npm install
npm start
```

Then hard-refresh (Ctrl+Shift+R). The version strings changed, but an old service worker or cache can still serve stale modules.

Note that `npm start` opens `http://localhost:8000`. Each origin has its own localStorage, so a saved diagram from another port won't appear.

## What changed, by area

| Area                                             | Issues                                                     |
| ------------------------------------------------ | ---------------------------------------------------------- |
| Layout: circular, hierarchical, groups, Optimize | #38, #39, #42, #49, #83–#88, #90 (+ #131 follow-up)        |
| Connectors and routing                           | #50, #75–#80                                               |
| SQL import                                       | #44, #56–#61                                               |
| SQL export                                       | #45, #54, #55                                              |
| State, persistence, undo/redo                    | #46, #52, #66–#68                                          |
| Interaction, a11y, UI                            | #43, #53, #64, #70–#74, #81, #82                           |
| Export and share links                           | #41, #65, #69                                              |
| Security                                         | #40 (XSS in focus banner), #47 (SRI hashes on CDN scripts) |
| Cleanup, docs, tooling                           | #48, #89, #91, #63, #62                                    |

#39, #49 and #50 landed through PR #51. #40–#45, #47 and #48 were committed straight to `main`, which #135 merged in. Everything from #38 onwards went through PRs into `testing/issues`: `gh pr list --state merged --base testing/issues --limit 60`.

## Manual test checklist

Unit tests don't cover `app.js` or rendering, so these checks matter most:

1. **Load:** the app opens with no console errors. (A syntax error from the #90 merge stopped it loading at all until #131.)
2. **Layouts:** try Grid, Circular and Hierarchical on the sample and on `samples/` (chinook, northwind, scott). Check that tables don't overlap and that group boxes don't overlap each other.
3. **Ungrouped tables + Optimize:** use a schema with groups and some ungrouped tables. Press `O` several times. Groups should stay compact, and ungrouped tables should never sit inside a group box (#90, #131).
4. **Drag:** drag a table, then reload; the position should persist (#52). Ctrl+Z / Ctrl+Y should undo and redo the drag (#46).
5. **Group focus and collapse:** focus a group and exit; collapse and expand a group. Manual positions should survive both (#70, #83).
6. **Search and Neighbours filter:** dimming should cover lines, labels and bridges, and survive a re-render (#82).
7. **Zoom and pan:** mouse wheel, trackpad pinch, `+` / `-` / `0` / `F`. Zoom should stay anchored on the cursor or the centre (#74).
8. **SQL import:** paste a script with quoted, bracketed and schema-qualified names, `GO` batches, `ALTER TABLE ... ADD PRIMARY KEY`, and composite FKs (#56–#60).
9. **SQL export:** export in each dialect. The SQLite output should be valid DDL, and ON DELETE/UPDATE should come from the YAML (#54, #55).
10. **Export and share:** PNG and SVG of a diagram larger than the viewport (#41, #69). Copy Link, then open the link in a new tab (#65).
11. **Large schema:** about 500 tables. Optimize should finish in a few seconds, and panning should stay smooth with virtualization (#80, #88).
12. **Themes:** switch all five themes and reload; the dropdown should match the theme after reload (#72), and header text should stay readable (#81).

## Corrections and gotchas

- **The Prettier config is in `package.json`** (`"prettier"` key: 100 columns, es5 trailing commas, `arrowParens: avoid`, `endOfLine: auto`). #134 added a `.prettierrc.json` that Prettier never read, because the `package.json` key takes precedence; #135 deleted it. The #134 PR description is wrong on this point.
- **Use `git blame` without the reformat:** run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once.
- **Cache-busting:** all modules are now at `?v=20261002-3`. When editing a module, follow the cascade rule in `.claude/CLAUDE.md`, and remember the `new Worker(...)` URL. `tests/cache-busting.test.js` checks that the strings stay consistent.

## Leftovers and next steps

1. **Merge to `main`:** after manual testing, open a PR from `testing/issues` to `main`, using a merge commit (not squash) so the reformat hash in `.git-blame-ignore-revs` stays valid. Your local `main` checkout is behind; pull it afterwards.
2. **Duplicated group-box code** (part of #91, not done): `_computeGroupBox`, `calculateGroupBounds` and the inline `makeGroupBox` in `optimizeGroupedLayout` each use different padding, and the group-overlap loop is duplicated too. #91 is closed, so file a new issue if you want this tracked.
3. **Test lint:** `npx eslint tests` reports 3 errors. Tests aren't in the `lint` script.
4. **Coverage:** thresholds sit at the current baseline (55/50/56/55%). `app.js` has no tests, so raise them as tests are added.
5. **`.prettierignore`** still lists `.claude/skills/`, which no longer exists. It's harmless.
6. **#36 and #37:** layout enhancements (a full Sugiyama layout, ELK/dagre backends), not started.
