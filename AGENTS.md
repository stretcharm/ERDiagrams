# AGENTS.md — ER Diagram Viewer

Guidance for AI coding agents working in this repository. This file mirrors the
project conventions in `.claude/CLAUDE.md` and the schema reference in
`documentation/YAML_FORMAT.md`. These instructions bias toward caution over
speed — use judgment on trivial tasks.

## Working Principles

1. **Think before coding.** State assumptions explicitly; if uncertain, ask.
   Surface tradeoffs and simpler alternatives instead of silently picking one.
2. **Simplicity first.** Write the minimum code that solves the problem. No
   speculative features, abstractions, configurability, or error handling for
   impossible scenarios. If 200 lines could be 50, rewrite it.
3. **Surgical changes.** Touch only what the task requires. Don't refactor or
   reformat adjacent code. Match existing style. Remove only the orphans your
   own changes create; mention pre-existing dead code rather than deleting it.
4. **Goal-driven execution.** For multi-step tasks, state a brief plan with a
   verification check for each step, and loop until verified.

## Project Overview

**ER Diagram Viewer** is a vanilla JavaScript, zero-build-step web application
for visualizing Entity-Relationship diagrams from YAML data models. No React,
no TypeScript, no bundler — it runs directly in the browser as ES modules.

The primary target is `index.html` + `js/` + `css/`. There is a separate
React/TypeScript prototype in `er-diagram-viewer/` that is experimental and
**not** the primary target — do not work there unless asked.

### Run

```bash
npm start                    # http-server on port 8000 (opens browser)
npm run dev                  # same with CORS headers
npm run serve                # python -m http.server 8000 (alternative)
```

No build is required. The `npm run build` script is a no-op placeholder.
Editing a `.js` file and refreshing the browser is all that's needed.

## File Structure

```
index.html              # Entry point — loads ES modules, defines all UI markup
css/
└── styles.css          # All styling and theme definitions (CSS custom properties)
js/
├── app.js              # Main app class; event handling, module coordination
├── config.js           # Constants: zoom limits, table sizes, themes, sample data
├── state.js            # State management (observer pattern), undo/redo, localStorage
├── utils.js            # YAML parsing/validation, geometry, DOM helpers, debounce
├── layout-engine.js    # Grid/Circular/Hierarchical layouts, collision detection
├── diagram-renderer.js # SVG rendering: tables, groups, connection paths
├── export.js           # PNG/SVG/SQL DDL export, shareable URL generation
└── sql-parser.js       # SQL DDL → YAML import parser
tests/
├── utils.test.js       # Unit tests for utils.js
└── sql-parser.test.js  # Unit tests for sql-parser.js
documentation/
└── YAML_FORMAT.md      # Full YAML schema reference (read this for schema questions)
sample_er.yml           # Reference YAML — use as schema example
```

## Architecture

All modules are singleton instances or pure exports.

| Module                | Export                                                | Role                                                                              |
| --------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------- |
| `config.js`           | `CONFIG`, `THEMES`, `SAMPLE_DATA`, `DEFAULT_SETTINGS` | App-wide constants; never mutated at runtime                                      |
| `state.js`            | `stateManager`                                        | Single source of truth; observer pattern; undo/redo stack; localStorage auto-save |
| `utils.js`            | named functions                                       | Pure helpers: `validateYAML()`, `parseYAML()`, `debounce()`, geometry utils       |
| `layout-engine.js`    | `layoutEngine`                                        | Calculates table positions; collision resolution; force-directed opt              |
| `diagram-renderer.js` | `diagramRenderer`                                     | Renders SVG connections and DOM table elements; owns the canvas                   |
| `export.js`           | `exportManager`                                       | Handles all export types                                                          |
| `sql-parser.js`       | `sqlParser`                                           | Parses SQL DDL into the internal YAML schema format                               |
| `app.js`              | `ERDiagramApp` (instantiated)                         | Wires everything together; handles user input                                     |

### State Flow

1. User action (drag, YAML load, layout change) → `app.js` handler
2. Handler updates `stateManager` → triggers observers
3. `diagramRenderer` observes state changes → re-renders SVG/DOM
4. `layoutEngine` calculates positions on demand (layout button, initial load)

### Cache-Busting

Imports use version query strings for cache-busting without a build step:

```javascript
import { CONFIG } from './config.js?v=20260523-4';
```

When modifying a module, bump the version string in **all** files that import
it, including `index.html` script tags. Forgetting this is the most common
pitfall — a stale browser cache will silently use the old file.

### Themes

Defined in `config.js` as objects of CSS custom property overrides, applied by
setting properties on `:root` in JavaScript. Adding a theme requires an entry
in the `THEMES` object plus an option in the `index.html` theme selector.

## Code Conventions

- **ES modules** (`import`/`export`) — no CommonJS `require()`.
- **No framework** — vanilla DOM APIs only.
- **Style**: 4-space indent, single quotes, trailing commas (Prettier-enforced).
- **No `var`** — `const` by default, `let` only when reassignment is needed.
- **Console**: `console.warn()` and `console.error()` are allowed;
  `console.log()` triggers an ESLint warning.
- **Classes** for stateful managers; **singletons** export a single instance
  (e.g. `export const layoutEngine = new LayoutEngine()`).

## Testing, Linting, Validation

```bash
npm test            # run Jest (jsdom environment)
npm run test:watch  # watch mode
npm run test:coverage

npm run lint        # ESLint (warns on console.log, errors on var/unused)
npm run format      # Prettier (4-space indent, single quotes, trailing commas)
npm run validate    # lint + format-check + test
```

Test files live in `tests/*.test.js`. Only `utils.js` and `sql-parser.js` have
tests currently. Coverage thresholds are set to 70% (branches, functions,
lines, statements).

## Common Pitfalls

- **Bump the version string** when editing a module (see Cache-Busting above).
- **`state.js` is the only place** that should write to localStorage — never
  call `localStorage` directly elsewhere.
- **SVG vs DOM**: tables are DOM elements; connections/arrows are SVG paths in
  an overlay — they use different coordinate systems.
- **Collision detection runs after layout** — if you change position logic,
  verify collision resolution still fires.
- **`sql-parser.js` is separate from YAML parsing** — SQL import goes through
  `sqlParser`, then the result feeds the same YAML rendering pipeline.

## YAML Schema Quick Reference

The viewer accepts YAML with three top-level keys: `settings` (optional),
`groups` (optional), and `tables` (required). See `documentation/YAML_FORMAT.md`
for the full specification and `sample_er.yml` for a real-world example.

```yaml
settings: # optional global display defaults
    detail_mode: detailed # detailed | simple
    column_mode: all # all | key-ref-only
    max_visible_columns: 10

groups: # optional visual clusters
    auth:
        name: 'Authentication'
        color: '#2d6a4f'
        tables: [users, roles]

tables: # required
    users:
        description: 'Registered users'
        view: # optional per-table overrides of settings
            detail_mode: auto # auto | detailed | simple
            column_mode: auto # auto | all | key-ref-only
            max_visible_columns: 5
        columns:
            - name: id
              type: INT
              primary_key: true
              auto_increment: true
            - name: email
              type: VARCHAR(255)
              unique: true
            - name: role_id
              type: INT
              foreign_key:
                  table: roles
                  column: id
                  cardinality: many-to-one # one-to-one | one-to-many | many-to-one | many-to-many
```

Per-table `view` overrides changed via the table header icons are persisted
back into the YAML `view:` block automatically.
