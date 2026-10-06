# CLAUDE.md — ER Diagram Viewer

Behavioral guidelines for this project. These bias toward caution over speed — use judgment on trivial tasks.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them — don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:

- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it — don't delete it.

When your changes create orphans:

- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

For multi-step tasks, state a brief plan:

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
```

---

## Project Overview

**ER Diagram Viewer** is a vanilla JavaScript, zero-build-step web application for visualizing Entity-Relationship diagrams from YAML data models. No React, no TypeScript, no bundler — it runs directly in the browser as ES modules.

**To run:**

```bash
npm start        # http-server on port 8000 (opens browser)
npm run dev      # same with CORS headers
python -m http.server 8000   # alternative
```

There is a separate React/TypeScript prototype in `er-diagram-viewer/` — this is experimental and not the primary target. Work on `index.html` + `js/` + `css/`.

## Key File Structure

```
index.html              # Entry point — loads ES modules, defines all UI markup
css/
└── styles.css          # All styling and theme definitions (CSS custom properties)
js/
├── app.js              # Main app class; event handling, module coordination
├── config.js           # Constants: zoom limits, table sizes, theme palette copy, sample data
├── state.js            # State management (observer pattern), undo/redo, localStorage
├── utils.js            # YAML parsing/validation, geometry, DOM helpers, debounce
├── layout-engine.js    # Grid/Circular/Hierarchical layouts, collision detection
├── layout-worker.js    # Module Web Worker that runs LayoutEngine off the main thread
├── diagram-renderer.js # SVG rendering: tables, groups, connection paths
├── export.js           # PNG/SVG/SQL DDL export, shareable URL generation
└── sql-parser.js       # SQL DDL → YAML import parser
tests/                  # Jest suites: utils, sql-parser, layout-engine, diagram-renderer,
                        #   export, state, color (theme contrast), cache-busting, performance
documentation/
└── YAML_FORMAT.md      # Full YAML schema reference (read this for schema questions)
samples/                # Example schemas (chinook, northwind, scott)
sample_er.yml           # Reference YAML — use as schema example
```

## Architecture

### Modules (all are singleton instances or pure exports)

| Module                | Export                                                | Role                                                                                        |
| --------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `config.js`           | `CONFIG`, `THEMES`, `SAMPLE_DATA`, `DEFAULT_SETTINGS` | App-wide constants; never mutated at runtime. `THEMES` is only read by the contrast tests   |
| `state.js`            | `stateManager`                                        | Single source of truth; observer pattern; undo/redo stack; localStorage auto-save           |
| `utils.js`            | named functions                                       | Pure helpers: `validateYAML()`, `parseYAML()`, `debounce()`, geometry utils                 |
| `layout-engine.js`    | `layoutEngine`, `LayoutEngine`                        | Calculates table positions; collision resolution; force-directed opt                        |
| `layout-worker.js`    | — (worker script)                                     | Runs its own `LayoutEngine` for `app.js`; falls back to the main thread if the worker fails |
| `diagram-renderer.js` | `diagramRenderer`                                     | Renders SVG connections and DOM table elements; owns the canvas                             |
| `export.js`           | `exportManager`                                       | Handles all export types                                                                    |
| `sql-parser.js`       | `sqlParser`                                           | Parses SQL DDL into the internal YAML schema format                                         |
| `app.js`              | `ERDiagramApp` (instantiated)                         | Wires everything together; handles user input                                               |

### Cache-Busting

Imports use version query strings for cache-busting without a build step:

```javascript
import { CONFIG } from './config.js?v=20260523-4';
```

When modifying a module, bump the version string in **all** files that import it, including `new Worker(...)` URLs and `index.html` script tags. Because the importer's content then changes, cascade the bump up the import chain: if `utils.js` changes, bump every module that imports `utils.js`, then bump `app.js` (and `index.html`) if they import those modules.

### State Flow

1. User action (drag, YAML load, layout change) → `app.js` handler
2. Handler updates `stateManager` → triggers observers
3. `diagramRenderer` observes state changes → re-renders SVG/DOM
4. `layoutEngine` calculates positions on demand (layout button, initial load)

### Themes

Pure CSS: each theme is a `[data-theme="name"]` block of custom properties in `css/styles.css`, applied by setting `data-theme` on `<body>`. `THEMES` in `config.js` is a copy of those palettes that `tests/color.test.js` uses to check text contrast. Adding a theme requires: the CSS block + option in the `index.html` theme selector + a matching `THEMES` entry.

### YAML Schema

The viewer accepts YAML with three top-level keys: `settings` (optional), `groups` (optional), `tables` (required). See `documentation/YAML_FORMAT.md` for the full specification and `sample_er.yml` for a real-world example.

## Development

### Testing

```bash
npm test            # run Jest
npm run test:watch  # watch mode
npm run test:coverage
```

- Tests use Jest + jsdom environment
- Test files: `tests/*.test.js`
- Every module except `app.js` and `layout-worker.js` has a suite; `cache-busting.test.js` checks version strings are consistent

### Linting / Formatting

```bash
npm run lint        # ESLint (warns on console.log, errors on var/unused)
npm run format      # Prettier (4-space indent, single quotes, trailing commas)
npm run validate    # lint + format-check + test
```

### No Build Required

There is no Webpack, Vite, or Rollup. Editing a `.js` file and refreshing the browser is all that's needed. The `npm run build` script is a no-op placeholder.

## Code Conventions

- **ES modules** (`import`/`export`) — no CommonJS `require()`
- **No framework** — vanilla DOM APIs only
- **Style**: 4-space indent, single quotes, trailing commas (Prettier enforces this)
- **No `var`** — `const` by default, `let` when reassignment is needed
- **Console**: `console.warn()` and `console.error()` are allowed; `console.log()` triggers an ESLint warning
- **Classes**: used for stateful managers (`ERDiagramApp`, `LayoutEngine`, etc.)
- **Singletons**: modules export a single instance (e.g., `export const layoutEngine = new LayoutEngine()`)

## Common Pitfalls

- **Don't forget the version string** when editing a module — stale browser cache will silently use the old file; remember to bump `new Worker(...)` URLs and cascade the bump up the import chain
- **`state.js` is the only place** that should write to localStorage — don't call `localStorage` directly elsewhere
- **SVG vs DOM**: tables are DOM elements; connections/arrows are SVG paths in an overlay — they use different coordinate systems
- **Collision detection runs after layout** — if you change position logic, verify collision resolution still fires
- **`sql-parser.js` is separate from YAML parsing** — SQL import goes through `sqlParser`, then the result is fed to the same YAML rendering pipeline

## YAML Format Quick Reference

```yaml
settings:
    detail_mode: detailed # or: simple
    column_mode: all # or: key-ref-only
    max_visible_columns: 10

groups:
    group_key:
        name: 'Display Name'
        tables: [table1, table2]
        color: '#4a9eff'

tables:
    table_name:
        description: 'optional description'
        columns:
            - name: id
              type: INTEGER
              primary_key: true
            - name: user_id
              type: INTEGER
              foreign_key:
                  table: other_table
                  column: id
                  cardinality: many-to-one # one-to-one | one-to-many | many-to-one | many-to-many
```

Full spec: `documentation/YAML_FORMAT.md`

---

**Last Updated:** October 2, 2026
