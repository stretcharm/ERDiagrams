# ER Diagram Tool — Redesign & Feature Proposal

## Executive Summary

This document proposes a redesign of the ER Diagram Viewer into a **fully-featured, AI-friendly ERD design tool** that works primarily from text-based configuration files (YAML/SQL) and supports SQL import as a first-class workflow. The goal is a tool that is practical for real database design work, easy to version-control, and natural to use with chat-based AI assistants.

---

## Current State Assessment

### What Works Well
- Solid rendering engine with SVG-based relationship lines (4 styles)
- 5 layout algorithms (grid, circular, hierarchical, grouped, force-directed)
- YAML-to-diagram pipeline with validation
- SQL DDL export (PostgreSQL, MySQL, SQLite)
- 5 polished themes with dark mode auto-detection
- State management with undo/redo (50 levels)
- Auto-save to localStorage
- Keyboard shortcuts, accessibility (ARIA), responsive CSS
- Clean modular architecture across 7 JS files (~5,600 LOC)

### What Doesn't Work / Is Missing
- **No SQL import** — the single biggest gap for real-world use
- **No table editing** — diagrams are read-only after loading
- **No project/file management** — no way to save, name, or manage multiple diagrams
- **Search/filter UI** not connected despite state support
- **React version** is an incomplete proof-of-concept (~40% done)
- **No backend** — localStorage only, 5MB limit
- **Tests cover ~15%** — only utility functions tested
- **No build pipeline** — raw ES6 modules served directly

### Key Bugs Found
- `fitToScreen()` implementation incomplete
- SVG export crashes on empty diagrams (Infinity bounding box)
- Z-index collision between dragging tables and header
- localStorage quota can silently fail on large schemas
- HTML typos in index.html (`</span>` without open, `</p>` without open)

---

## Design Philosophy

### Core Principles

1. **Text-first** — All diagram state lives in human-readable YAML files. No binary formats, no proprietary databases. Easy to diff, merge, and version control.

2. **AI-friendly** — The YAML schema format is designed so a chat AI can read it, understand it, generate it, and modify it. AI can produce a complete ERD from a conversation.

3. **SQL is the source of truth** — Import from SQL DDL, export to SQL DDL. The tool bridges the gap between "code" (SQL) and "visual" (diagram).

4. **No backend required** — Runs entirely in the browser. Files saved locally via the File System Access API or downloaded as files. No server, no accounts, no lock-in.

5. **Progressive complexity** — Simple things are simple. Paste SQL, get a diagram. Advanced features (groups, annotations, layout hints) are opt-in.

---

## Proposed Architecture

### Drop the React Version

The vanilla JS version is more complete, faster, has zero build dependencies, and is already production-capable. The React version adds build complexity (Vite, MUI, ReactFlow) for less functionality. **Recommendation: archive `er-diagram-viewer/` and invest in the vanilla JS codebase.**

If a framework is desired later, migrate to a lightweight option like Lit or Preact — not a full React/MUI stack for what is fundamentally a single-page canvas tool.

### File-Based Project Model

```
my-database-project.erd.yml     ← single file, version-controlled
```

Or for larger projects:

```
project/
├── schema.erd.yml              ← main schema definition
├── schema.groups.yml           ← optional: group/layout overrides  
└── schema.layout.yml           ← optional: saved positions/viewport
```

The `.erd.yml` extension makes files identifiable and associable with the tool.

### Enhanced YAML Schema (v2)

```yaml
# schema: erd-v2
# dialect: postgresql
# description: E-commerce database schema

settings:
  dialect: postgresql            # Default SQL dialect for export
  notation: crow-foot            # crow-foot | chen | uml
  show_types: true
  show_descriptions: true

groups:
  core:
    name: "Core"
    tables: [users, products]
    color: "#4a9eff"
    collapsed: false             # NEW: collapse group in diagram

tables:
  users:
    description: "Application users"
    schema: public               # NEW: database schema
    columns:
      - name: id
        type: SERIAL
        primary_key: true
        description: "Auto-incrementing ID"
      - name: email
        type: VARCHAR(255)
        not_null: true           # NEW: explicit NOT NULL
        unique: true
        description: "Login email"
      - name: created_at
        type: TIMESTAMPTZ
        not_null: true
        default: "NOW()"        # NEW: default values
    
    indexes:                     # NEW: table-level indexes
      - name: idx_users_email
        columns: [email]
        unique: true
      - name: idx_users_created
        columns: [created_at]
    
    constraints:                 # NEW: check constraints
      - name: chk_email_format
        check: "email LIKE '%@%.%'"

  orders:
    description: "Purchase orders"
    columns:
      - name: id
        type: SERIAL
        primary_key: true
      - name: user_id
        type: INTEGER
        not_null: true
        foreign_key:
          table: users
          column: id
          cardinality: many-to-one
          on_delete: CASCADE     # NEW: referential actions
          on_update: CASCADE
      - name: status
        type: VARCHAR(20)
        not_null: true
        default: "'pending'"
        enum: [pending, confirmed, shipped, delivered, cancelled]  # NEW

# NEW: standalone relationships (for many-to-many junction tables)
relationships:
  - name: user_roles
    from: {table: users, column: id}
    to: {table: roles, column: id}
    type: many-to-many
    through: user_role_map       # junction table

# NEW: notes/annotations
notes:
  - text: "All timestamps are UTC"
    attached_to: null            # diagram-level note
  - text: "Soft-delete via deleted_at column"
    attached_to: users
```

### Backward Compatibility

The v2 schema is a superset of v1. All existing YAML files work unchanged. New fields (`not_null`, `default`, `indexes`, `constraints`, `enum`, `on_delete`, etc.) are optional.

---

## Feature Proposals

### P0 — Critical (Make the tool actually useful)

#### 1. SQL Import (DDL Parser)

**The most important missing feature.** Users have existing databases — they need to import them.

**Implementation approach:**
- Build a client-side SQL DDL parser (no backend needed)
- Support `CREATE TABLE`, `ALTER TABLE ADD CONSTRAINT`, `CREATE INDEX`
- Parse PostgreSQL, MySQL, and SQLite dialects
- Auto-detect dialect from syntax (e.g., `SERIAL` → PostgreSQL, `AUTO_INCREMENT` → MySQL)
- Handle multi-statement files with semicolons
- Preserve comments as descriptions

**User flow:**
1. Click "Import SQL" → paste DDL or drop a `.sql` file
2. Parser extracts tables, columns, types, PKs, FKs, indexes, constraints
3. Auto-generates YAML schema
4. Renders diagram with auto-layout
5. User can edit, rearrange, export

**SQL features to parse:**

| Feature | Priority |
|---------|----------|
| `CREATE TABLE` with columns and types | P0 |
| `PRIMARY KEY` (inline and table-level) | P0 |
| `FOREIGN KEY` / `REFERENCES` | P0 |
| `NOT NULL`, `DEFAULT`, `UNIQUE` | P0 |
| `CREATE INDEX` / `CREATE UNIQUE INDEX` | P1 |
| `ALTER TABLE ADD CONSTRAINT` | P1 |
| `CHECK` constraints | P2 |
| `COMMENT ON` (PostgreSQL) | P2 |
| `ENUM` types | P2 |
| `CREATE SCHEMA` | P2 |
| Views, functions, triggers | P3 (display only) |

**Stretch goal:** Paste a `pg_dump` or `mysqldump` output and get a diagram.

#### 2. Interactive Table Editor

Currently diagrams are read-only. Users must edit YAML and reload. This needs a visual editor:

- **Add table**: Click canvas → name it → add columns
- **Edit table**: Double-click table → edit columns, types, descriptions inline
- **Add column**: Click "+" button on table → type name, select type
- **Edit column**: Click column → inline edit name/type/constraints
- **Delete column/table**: Right-click context menu or delete key
- **Add relationship**: Drag from column to column on another table
- **Edit relationship**: Click relationship line → change cardinality, actions
- **All edits update the YAML** in real-time (two-way binding)

#### 3. YAML Editor Panel (Split View)

A side panel showing the live YAML source:

```
┌──────────────────────┬─────────────────────────┐
│                      │  # schema: erd-v2       │
│    [Diagram Canvas]  │  tables:                │
│                      │    users:               │
│                      │      columns:           │
│                      │        - name: id       │
│                      │          type: SERIAL   │
└──────────────────────┴─────────────────────────┘
```

- Syntax-highlighted YAML editor (use CodeMirror 6 — lightweight, no build step needed)
- **Two-way sync**: edit YAML → diagram updates; edit diagram → YAML updates
- Validation errors shown inline in the editor
- Collapsible panel (toggle with keyboard shortcut)
- This is the key "AI-friendly" feature — an AI assistant produces YAML, user pastes it, diagram appears

#### 4. File Management

Replace the current "paste YAML in modal" workflow:

- **Open file**: Use the File System Access API (`showOpenFilePicker`) to open `.yml`/`.yaml`/`.sql` files directly from disk
- **Save file**: Save back to the same file on disk (with `showSaveFilePicker` fallback)
- **Drag and drop**: Drop a file onto the app to open it
- **Recent files**: Track recently opened files in localStorage
- **New diagram**: Start with a blank canvas or from a template
- **Auto-save**: Save to the open file periodically (with dirty indicator)
- **Export**: Download as YAML, SQL, PNG, SVG, PDF

The File System Access API works in Chrome/Edge (the primary targets). For Firefox/Safari, fall back to download/upload.

---

### P1 — Important (Professional-grade features)

#### 5. Search and Filter

The state management already has `searchQuery` — wire it up:

- Search box in the toolbar (or `Ctrl+F`)
- Search by table name, column name, type, or description
- Highlight matching tables/columns on the canvas
- Filter to show only matching tables (dim or hide others)
- Click search result → pan to and highlight that table

#### 6. Diagram Annotations and Notes

- Sticky notes on the canvas (free-positioned text boxes)
- Per-table notes (shown on hover or in a panel)
- Color-coded labels/tags on tables
- Stored in YAML under a `notes:` section
- Useful for documenting design decisions ("why is this denormalized?")

#### 7. Multiple Diagram Views

One project, multiple views:

- **Full schema view**: all tables
- **Filtered views**: saved subsets (e.g., "User tables only", "Order flow")
- **Comparison view**: diff two versions of a schema side-by-side
- Views are defined in YAML and saved with the project

```yaml
views:
  user_flow:
    name: "User Flow"
    tables: [users, sessions, user_roles, roles]
    layout: hierarchical
  
  order_pipeline:
    name: "Order Pipeline"
    tables: [orders, order_items, products, inventory]
    layout: hierarchical
```

#### 8. Enhanced SQL Export

Improve the existing SQL export:

- **Migration generation**: Diff two schemas → generate `ALTER TABLE` migration SQL
- **Dialect-specific features**: PostgreSQL extensions, MySQL engine options, SQLite pragmas
- **DROP IF EXISTS** option
- **CREATE OR REPLACE** where supported
- **Comments**: Include column descriptions as SQL comments
- **Seed data templates**: Generate `INSERT` statement templates
- Copy to clipboard button (not just file download)

#### 9. Relationship Visualization Improvements

- **Crow's foot notation** (standard ERD notation) — currently uses arrows
- **Chen notation** option (diamonds for relationships)
- **Cardinality labels** on relationship lines (1, *, 0..1, 1..*)
- **Click relationship** → highlight both connected tables
- **Hover relationship** → show tooltip with FK details
- **Relationship routing**: avoid overlapping lines, route around tables
- **Self-referencing relationships** (e.g., `employees.manager_id → employees.id`)

#### 10. Minimap

For large diagrams (20+ tables):

- Small overview in corner showing all tables as dots/rectangles
- Viewport rectangle showing current visible area
- Click minimap to navigate
- Drag viewport rectangle to pan

---

### P2 — Nice to Have (Power features)

#### 11. Database Dialect Awareness

Type mapping and validation per dialect:

| Feature | PostgreSQL | MySQL | SQLite |
|---------|-----------|-------|--------|
| `SERIAL` | ✅ `SERIAL` | → `INT AUTO_INCREMENT` | → `INTEGER` |
| `TIMESTAMPTZ` | ✅ | → `TIMESTAMP` | → `TEXT` |
| `BOOLEAN` | ✅ | → `TINYINT(1)` | → `INTEGER` |
| `UUID` | ✅ | → `CHAR(36)` | → `TEXT` |
| `JSONB` | ✅ | → `JSON` | → `TEXT` |
| `TEXT[]` | ✅ | ❌ | ❌ |

- Show warnings when using dialect-specific types
- Auto-convert types when switching dialects
- Suggest appropriate types for common patterns

#### 12. Schema Validation & Linting

Real-time checks as you design:

- **Missing primary key** warning
- **Orphan tables** (no relationships) — info
- **Naming convention** checks (snake_case, PascalCase, etc.)
- **Redundant indexes** detection
- **Missing NOT NULL** on foreign keys — warning
- **Circular foreign keys** — error
- **Unused columns** heuristic
- **Normalization suggestions** (1NF/2NF/3NF violations)
- Display as a "Problems" panel (like VS Code's)

#### 13. Template Library

Pre-built schemas for common patterns:

- **Auth**: users, roles, permissions, sessions
- **E-commerce**: products, orders, cart, payments
- **CMS**: posts, categories, tags, comments, media
- **SaaS multi-tenant**: organizations, memberships, billing
- **Social**: profiles, follows, posts, likes, messages
- **Inventory**: products, warehouses, stock_movements

Users can start from a template and customize.

#### 14. Diff and History

- Visual diff between two schema versions (added/removed/changed tables highlighted in green/red/yellow)
- Timeline of changes (from undo history)
- Export diff as migration SQL
- Compare current schema with an imported SQL file

#### 15. AI Integration Points

Design the YAML format and tool UX to work seamlessly with AI chat:

- **"Generate ERD from description"**: User describes their app, AI produces YAML, user pastes it
- **"Add a table"**: AI generates YAML snippet, user pastes into editor panel
- **"Explain this schema"**: Export YAML → paste to AI → get documentation
- **"Generate migration"**: Export two YAMLs → AI produces ALTER statements
- **"Normalize this"**: AI analyzes YAML and suggests improvements
- **Clipboard-friendly**: One-click copy entire YAML to clipboard
- **Schema docs export**: Generate markdown documentation from YAML (table of tables, columns, relationships)

The YAML format is already well-suited for this. Key enhancement: add a `# schema: erd-v2` header so AI assistants can identify the format.

---

### P3 — Future Vision

#### 16. Real-time Collaboration (If Backend Added)

Only if a backend is introduced:
- WebSocket-based live editing
- Cursor presence (see other users' cursors)
- Conflict resolution
- Comments and discussion threads

#### 17. Database Reverse Engineering (Live Connection)

Connect to a running database and import the schema:
- Would require a lightweight backend proxy or Electron wrapper
- Support PostgreSQL `information_schema` queries
- Support MySQL `SHOW CREATE TABLE`
- Support SQLite `.schema`

#### 18. ERD-to-Code Generation

Generate application code from the schema:
- Prisma schema
- TypeORM entities
- SQLAlchemy models
- Django models
- Drizzle schema
- API endpoint stubs

---

## Implementation Plan

### Phase 1: SQL Import + Bug Fixes (Foundation)
**Goal: Make the tool useful for real database work**

| Task | Effort | Details |
|------|--------|---------|
| Fix HTML typos in index.html | Small | Broken `</span>` and `</p>` tags |
| Fix empty diagram SVG export crash | Small | Guard against Infinity bounding box |
| Fix z-index collision (header vs dragging) | Small | Change dragging z-index |
| Build SQL DDL parser | Large | Client-side parser for CREATE TABLE, FK, INDEX |
| Add "Import SQL" button and modal | Medium | File drop + paste, dialect auto-detect |
| Add drag-and-drop file loading | Medium | Drop `.yml`/`.sql` files onto canvas |
| Connect search/filter UI | Medium | Wire existing state to a search input |
| Upgrade YAML schema to v2 | Medium | Add NOT NULL, defaults, indexes, constraints, enums |

### Phase 2: Interactive Editing (Make It a Design Tool)
**Goal: Two-way editing — visual and text**

| Task | Effort | Details |
|------|--------|---------|
| Add CodeMirror 6 YAML editor panel | Large | Split view, syntax highlighting, live sync |
| Table creation UI | Large | Click canvas → add table dialog |
| Column editing | Large | Inline edit on double-click |
| Relationship creation by drag | Large | Drag from column → drop on target column |
| Context menu (right-click) | Medium | Edit, delete, duplicate, add column |
| Two-way YAML ↔ diagram sync | Large | Edits in either update the other |
| File System Access API integration | Medium | Open/save files directly |
| Dirty state indicator | Small | Show unsaved changes |

### Phase 3: Professional Polish
**Goal: Production-quality tool**

| Task | Effort | Details |
|------|--------|---------|
| Crow's foot notation | Medium | Standard ERD notation option |
| Cardinality labels on lines | Medium | Show 1, *, 0..1 on relationship lines |
| Minimap | Medium | Overview navigation for large diagrams |
| Schema validation/linting panel | Medium | Warnings and errors panel |
| Template library | Medium | 6+ pre-built schema templates |
| Diagram annotations/notes | Medium | Sticky notes on canvas |
| Enhanced SQL export (migrations) | Large | Schema diff → ALTER statements |
| Multiple views per project | Medium | Saved filtered views |
| PDF export | Small | Print-optimized rendering |
| Keyboard shortcut improvements | Small | Ctrl+S save, Ctrl+Z undo, Ctrl+Y redo |

### Phase 4: AI & Advanced Features
**Goal: Best-in-class AI-assisted database design**

| Task | Effort | Details |
|------|--------|---------|
| Schema documentation generator | Medium | YAML → Markdown docs |
| Dialect-aware type mapping | Medium | Auto-convert types between dialects |
| Diff/comparison view | Large | Visual schema diff |
| One-click copy YAML to clipboard | Small | For pasting to AI |
| ERD-to-code generation | Large | Prisma, TypeORM, SQLAlchemy output |
| History browser UI | Medium | Visual timeline of changes |
| Performance: virtual rendering | Large | Handle 500+ table diagrams |

---

## Technical Decisions

### Keep It Client-Side

No backend. The browser is the runtime. Benefits:
- **Zero infrastructure** — open an HTML file and go
- **Privacy** — schemas never leave the user's machine
- **Simplicity** — no auth, no deployment, no server costs
- **Offline-capable** — works without internet (after first load of CDN libs)
- **Portable** — email the HTML file to someone

If persistence beyond localStorage is needed, use the **File System Access API** (Chrome/Edge) or **IndexedDB** for larger storage.

### SQL Parser Approach

Build a lightweight DDL parser, not a full SQL parser. Focus on:
- Tokenizer: split on whitespace, parentheses, commas, semicolons
- Statement recognizer: `CREATE TABLE`, `ALTER TABLE`, `CREATE INDEX`
- Column parser: name, type, constraints (inline)
- Constraint parser: `PRIMARY KEY`, `FOREIGN KEY ... REFERENCES`, `UNIQUE`, `CHECK`

This is ~500-800 lines of JavaScript. No need for a grammar library (PEG.js, nearley) for DDL-only parsing. Keep it simple and handle the 95% case.

Alternatively, use an existing lightweight library if one fits (e.g., `sql-ddl-to-json-schema` or similar).

### Editor Choice: CodeMirror 6

For the YAML editor panel:
- CodeMirror 6 is modular — import only what's needed
- Available as ES modules from CDN (no build step)
- YAML mode, syntax highlighting, bracket matching, search
- Lightweight (~40KB gzipped for core + YAML mode)
- Better than Monaco (which is 2MB+ and overkill)

### No Build Step (Optional Vite for Dev)

Keep the "open index.html and it works" model:
- ES modules loaded directly in the browser
- CDN for dependencies (js-yaml, CodeMirror)
- Optional Vite config for development (hot reload, bundling for production)
- Single-file distribution: `npx vite build` → one HTML file with inlined assets

---

## YAML Format: AI Integration Guide

The YAML format should include a machine-readable header so AI tools can identify and work with it:

```yaml
# format: erd-schema
# version: 2
# dialect: postgresql
# generated-by: er-diagram-tool
# description: User management system for SaaS application
```

### AI Workflow Examples

**User → AI: "Create an ERD for a blog platform"**

AI responds with:
```yaml
# format: erd-schema
# version: 2
# dialect: postgresql

tables:
  posts:
    description: "Blog posts"
    columns:
      - {name: id, type: SERIAL, primary_key: true}
      - {name: title, type: VARCHAR(255), not_null: true}
      - {name: body, type: TEXT, not_null: true}
      - {name: author_id, type: INTEGER, not_null: true, foreign_key: {table: users, column: id, cardinality: many-to-one, on_delete: CASCADE}}
      - {name: published_at, type: TIMESTAMPTZ}
      - {name: created_at, type: TIMESTAMPTZ, not_null: true, default: "NOW()"}
  
  users:
    description: "Blog authors and readers"
    columns:
      - {name: id, type: SERIAL, primary_key: true}
      - {name: username, type: VARCHAR(50), not_null: true, unique: true}
      - {name: email, type: VARCHAR(255), not_null: true, unique: true}
  
  comments:
    description: "Comments on posts"
    columns:
      - {name: id, type: SERIAL, primary_key: true}
      - {name: post_id, type: INTEGER, not_null: true, foreign_key: {table: posts, column: id, cardinality: many-to-one, on_delete: CASCADE}}
      - {name: user_id, type: INTEGER, not_null: true, foreign_key: {table: users, column: id, cardinality: many-to-one, on_delete: CASCADE}}
      - {name: body, type: TEXT, not_null: true}
      - {name: created_at, type: TIMESTAMPTZ, not_null: true, default: "NOW()"}

  tags:
    description: "Content tags"
    columns:
      - {name: id, type: SERIAL, primary_key: true}
      - {name: name, type: VARCHAR(50), not_null: true, unique: true}

  post_tags:
    description: "Many-to-many junction for posts and tags"
    columns:
      - {name: post_id, type: INTEGER, primary_key: true, foreign_key: {table: posts, column: id, cardinality: many-to-one, on_delete: CASCADE}}
      - {name: tag_id, type: INTEGER, primary_key: true, foreign_key: {table: tags, column: id, cardinality: many-to-one, on_delete: CASCADE}}

groups:
  content:
    name: "Content"
    tables: [posts, comments, tags, post_tags]
    color: "#4a9eff"
  identity:
    name: "Identity"
    tables: [users]
    color: "#ff6b6b"
```

User pastes this into the YAML editor panel → diagram renders instantly.

**User → AI: "Add a categories table with parent-child hierarchy"**

AI responds with a YAML snippet to merge:
```yaml
# Add to tables:
  categories:
    description: "Hierarchical content categories"
    columns:
      - {name: id, type: SERIAL, primary_key: true}
      - {name: name, type: VARCHAR(100), not_null: true}
      - {name: parent_id, type: INTEGER, foreign_key: {table: categories, column: id, cardinality: many-to-one, on_delete: SET NULL}}
      - {name: sort_order, type: INTEGER, default: "0"}

# Add to posts columns:
      - {name: category_id, type: INTEGER, foreign_key: {table: categories, column: id, cardinality: many-to-one, on_delete: SET NULL}}
```

---

## Comparison with Existing Tools

| Feature | This Tool (Proposed) | dbdiagram.io | DrawSQL | Lucidchart |
|---------|---------------------|-------------|---------|------------|
| Free / Open Source | ✅ | Freemium | Freemium | Paid |
| Offline / No Account | ✅ | ❌ | ❌ | ❌ |
| SQL Import | ✅ (proposed) | ✅ | ✅ | ❌ |
| Text-based source | ✅ YAML | ✅ DBML | ❌ | ❌ |
| AI-friendly format | ✅ | Partial | ❌ | ❌ |
| Visual editing | ✅ (proposed) | ❌ | ✅ | ✅ |
| Two-way sync (text ↔ visual) | ✅ (proposed) | ❌ | ❌ | ❌ |
| Version control friendly | ✅ | ❌ | ❌ | ❌ |
| Multi-dialect SQL | ✅ | ✅ | ✅ | ❌ |
| Self-hosted | ✅ | ❌ | ❌ | ❌ |
| Privacy (no data leaves machine) | ✅ | ❌ | ❌ | ❌ |

**Unique selling points:**
1. **Two-way sync** between visual diagram and YAML text — no other free tool does this
2. **AI-native** — designed for copy-paste workflows with chat AI
3. **Zero infrastructure** — single HTML file, works offline
4. **Version control native** — YAML files live in git alongside code

---

## Success Metrics

The tool is "done" when a user can:

1. ✅ Paste SQL DDL → see an ER diagram in seconds
2. ✅ Visually edit the diagram (add/remove/modify tables and relationships)
3. ✅ See YAML update live as they edit the diagram
4. ✅ Edit YAML and see the diagram update live
5. ✅ Save the YAML file to disk and commit it to git
6. ✅ Export production-ready SQL DDL for their chosen database
7. ✅ Copy the YAML to a chat AI, ask for changes, paste back the result
8. ✅ Open a `.erd.yml` file months later and pick up where they left off

---

## Appendix: Proposed File/Folder Structure

```
ERDiagrams/
├── index.html                    # Main application entry point
├── css/
│   └── styles.css                # All styles
├── js/
│   ├── app.js                    # Main controller
│   ├── config.js                 # Configuration and constants
│   ├── state.js                  # State management
│   ├── utils.js                  # Utility functions
│   ├── layout-engine.js          # Layout algorithms
│   ├── diagram-renderer.js       # Canvas rendering
│   ├── export.js                 # Export (SQL, SVG, PNG, PDF)
│   ├── sql-parser.js             # NEW: SQL DDL import parser
│   ├── table-editor.js           # NEW: Interactive table editing
│   ├── yaml-editor.js            # NEW: CodeMirror YAML editor panel
│   ├── file-manager.js           # NEW: File open/save/recent
│   ├── schema-validator.js       # NEW: Linting and validation rules
│   └── templates.js              # NEW: Schema templates
├── tests/
│   ├── utils.test.js
│   ├── sql-parser.test.js        # NEW
│   ├── export.test.js            # NEW
│   └── schema-validator.test.js  # NEW
├── templates/                    # NEW: Pre-built schema templates
│   ├── auth.erd.yml
│   ├── ecommerce.erd.yml
│   ├── cms.erd.yml
│   └── saas.erd.yml
├── docs/                         # NEW: consolidated documentation
│   ├── yaml-schema.md            # YAML format specification
│   ├── keyboard-shortcuts.md
│   └── ai-workflow.md            # Guide for using with AI assistants
├── package.json
├── README.md
└── CHANGELOG.md
```

Clean up: archive `old/`, `er-diagram-viewer/`, and `er-diagram-app copy*.html` into a `_archive/` folder or remove.
