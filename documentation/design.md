> **Scope note (June 2026):** The sections below ("Technology Stack" through "Migration Path")
> describe an _aspirational_ full-stack rewrite (React/TypeScript/Node/Postgres). The current product is
> a deliberately zero-build, vanilla-JS app (see `.claude/CLAUDE.md`). For work we actually intend to do
> against the current codebase, see **[Concrete Improvement Proposals](#concrete-improvement-proposals-june-2026)**
> at the end of this document, which maps directly to tracked GitHub issues.

Based on your existing ER diagram app, here's a comprehensive design and architecture for a more complete solution:

## Technology Stack

### Frontend

- **React** with TypeScript for the main application framework
- **React Flow** or **JointJS** for advanced diagramming capabilities
- **Redux Toolkit** for state management
- **Tailwind CSS** + **Radix UI** for styling and components
- **Monaco Editor** for SQL/code editing features
- **Vite** as the build tool

### Backend

- **Node.js** with **Express** or **Fastify**
- **PostgreSQL** for data storage
- **Redis** for caching and real-time features
- **WebSocket** (Socket.io) for real-time collaboration

### Additional Tools

- **Prisma** or **TypeORM** for database ORM
- **JWT** for authentication
- **Docker** for containerization
- **AWS S3** or similar for file storage

## Core Architecture

```
┌─────────────────────────────────────────────────┐
│                   Frontend                       │
├─────────────────────────────────────────────────┤
│  Components Layer                               │
│  ├── DiagramCanvas                             │
│  ├── TableEditor                               │
│  ├── RelationshipEditor                        │
│  └── Toolbar/Sidebar                           │
├─────────────────────────────────────────────────┤
│  State Management (Redux)                       │
│  ├── Diagram State                             │
│  ├── UI State                                  │
│  └── Collaboration State                       │
├─────────────────────────────────────────────────┤
│  Services Layer                                │
│  ├── DiagramService                            │
│  ├── ExportService                             │
│  └── CollaborationService                      │
└─────────────────────────────────────────────────┘
                        │
                        │ REST API / WebSocket
                        │
┌─────────────────────────────────────────────────┐
│                   Backend                        │
├─────────────────────────────────────────────────┤
│  API Layer                                      │
│  ├── REST Controllers                          │
│  ├── WebSocket Handlers                        │
│  └── Authentication Middleware                 │
├─────────────────────────────────────────────────┤
│  Business Logic Layer                          │
│  ├── DiagramManager                            │
│  ├── ValidationService                         │
│  └── ExportService                             │
├─────────────────────────────────────────────────┤
│  Data Access Layer                             │
│  ├── Repositories                              │
│  └── Database Models                           │
└─────────────────────────────────────────────────┘
```

## Key Features

### 1. **Advanced Diagramming**

- Auto-layout algorithms (Dagre, ELK.js)
- Smart connectors with multiple routing options
- Table grouping and clustering
- Minimap navigation
- Infinite canvas with virtualization
- Multi-select and bulk operations

### 2. **Data Modeling**

- Support for multiple database types (MySQL, PostgreSQL, MongoDB, etc.)
- Data type validation
- Index management
- Constraint definitions
- Computed columns
- Triggers and stored procedures

### 3. **Import/Export**

- Import from existing databases (reverse engineering)
- Import from SQL DDL scripts
- Export to multiple formats (SQL, JSON, XML, PNG, SVG, PDF)
- Database migration scripts generation
- Version control integration

### 4. **Collaboration**

- Real-time multi-user editing
- Commenting system
- Change tracking and history
- User permissions and roles
- Conflict resolution

### 5. **Advanced Features**

- AI-powered suggestions for normalization
- Performance analysis and optimization hints
- Data dictionary generation
- API endpoint generation
- Mock data generation

## Robust Design Patterns

### 1. **State Management**

```typescript
interface DiagramState {
    id: string;
    tables: Map<string, Table>;
    relationships: Map<string, Relationship>;
    groups: Map<string, Group>;
    viewport: Viewport;
    history: HistoryStack;
    collaborators: Map<string, Collaborator>;
}
```

### 2. **Command Pattern for Undo/Redo**

```typescript
interface Command {
    execute(): void;
    undo(): void;
    redo(): void;
}

class AddTableCommand implements Command {
    constructor(
        private diagram: Diagram,
        private table: Table
    ) {}

    execute() {
        this.diagram.addTable(this.table);
    }

    undo() {
        this.diagram.removeTable(this.table.id);
    }

    redo() {
        this.execute();
    }
}
```

### 3. **Event-Driven Architecture**

```typescript
class DiagramEventBus {
    on(event: DiagramEvent, handler: EventHandler): void;
    emit(event: DiagramEvent, data: any): void;
    off(event: DiagramEvent, handler: EventHandler): void;
}

// Usage
eventBus.on('table:added', table => {
    // Update UI
    // Sync with backend
    // Notify collaborators
});
```

### 4. **Plugin Architecture**

```typescript
interface Plugin {
    name: string;
    version: string;
    init(context: PluginContext): void;
    destroy(): void;
}

class ExportPlugin implements Plugin {
    // Custom export formats
}
```

## Performance Optimizations

1. **Virtual Rendering**: Only render visible elements
2. **Web Workers**: Offload heavy computations
3. **Debouncing**: For real-time sync and auto-save
4. **Lazy Loading**: Load diagram parts on demand
5. **Canvas Optimization**: Use WebGL for large diagrams

## Security Considerations

1. **Authentication**: JWT with refresh tokens
2. **Authorization**: Role-based access control
3. **Data Encryption**: At rest and in transit
4. **Input Validation**: Schema validation for all inputs
5. **Rate Limiting**: Prevent abuse
6. **SQL Injection Prevention**: Parameterized queries

## Testing Strategy

1. **Unit Tests**: Jest for components and logic
2. **Integration Tests**: For API endpoints
3. **E2E Tests**: Cypress or Playwright
4. **Performance Tests**: Load testing with k6
5. **Visual Regression**: Percy or Chromatic

## Deployment Architecture

```yaml
version: '3.8'
services:
    frontend:
        build: ./frontend
        environment:
            - VITE_API_URL=${API_URL}

    backend:
        build: ./backend
        environment:
            - DATABASE_URL=${DATABASE_URL}
            - REDIS_URL=${REDIS_URL}
        depends_on:
            - postgres
            - redis

    postgres:
        image: postgres:15
        volumes:
            - postgres_data:/var/lib/postgresql/data

    redis:
        image: redis:7-alpine
```

## Migration Path from Current App

1. **Phase 1**: Extract core logic into modules
2. **Phase 2**: Add TypeScript and testing
3. **Phase 3**: Implement backend API
4. **Phase 4**: Add real-time features
5. **Phase 5**: Implement advanced features

This architecture provides a solid foundation for building a professional-grade ER diagram tool that can scale with user needs while maintaining performance and reliability.

---

# Concrete Improvement Proposals (June 2026)

This section is grounded in the **current** vanilla-JS, zero-build codebase (`index.html` + `js/` + `css/`)
and is the actionable plan. The dominant theme is **layout quality** and **scaling to large, complex
databases**. Each proposal links to a tracked GitHub issue.

## Where the current layout falls short

| Area                 | Current behaviour                                                                             | File                         | Problem at scale                                            |
| -------------------- | --------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------- |
| Grid layout          | `ceil(sqrt(n))` grid by insertion order; relationships ignored                                | `js/layout-engine.js:208`    | Related tables placed far apart → long, crossing connectors |
| Hierarchical layout  | Topological levels, but no within-level ordering and no parent centering                      | `js/layout-engine.js:281`    | Dense FK graphs become a tangle                             |
| Collision resolution | 140 iterations of all-pairs O(n²) checks, 1px nudges                                          | `js/layout-engine.js:563`    | Slow + sprawling on big schemas                             |
| Force optimization   | All-pairs O(n²) repulsion, fixed iterations, main thread                                      | `js/layout-engine.js:704`    | Freezes UI on large inputs                                  |
| Grouped packing      | Groups gridded by iteration order; intra-group = `sqrt(n)` grid                               | `js/layout-engine.js:320`    | Connected groups/tables not placed near each other          |
| Connector routing    | Per-edge O(obstacles²) waypoints + O(points²) visibility graph + O(V²) Dijkstra, every render | `js/diagram-renderer.js:915` | Effectively unusable for dense diagrams                     |
| Rendering            | Every table is always a DOM node; full re-render each change                                  | `js/diagram-renderer.js:127` | No virtualization → slow pan/zoom                           |
| Navigation           | Auto-fit + manual zoom only                                                                   | —                            | No minimap, search, or per-group focus                      |

## Proposals

> **Status (June 2026 review):** Proposals #1–#9 have all shipped, **except the virtualization
> half of #4** (only the Web Worker landed — tracked forward as [#23](../../issues/23)). GitHub issues
> #1, #2, #3 and #7 are implemented in code but were left open and should be closed. The second round of
> proposals from the latest full review is in
> **[Round 2 — Post-implementation review](#round-2--post-implementation-review-june-2026)** below.

### 1. Relationship-aware layered layout — [#1](../../issues/1) ✅ _shipped_

Replace the naive grid/hierarchical placement with a hand-rolled **Sugiyama-style layered layout** as the
default auto-layout (no Dagre/ELK dependency required to preserve the zero-build constraint):
layer assignment (reuse `buildDependencyGraph`/`topologicalSort`) → **barycenter/median crossing
minimization** across layers → coordinate assignment that centers parents over children and respects measured
table sizes. Break cycles before ranking; place M:N bridge tables between their parents.

### 2. Scalable collision & force optimization — [#2](../../issues/2) ✅ _shipped_

Introduce a **uniform spatial grid / hash** so overlap and repulsion checks only test neighbours
(O(n²) → ~O(n)). Separate colliding tables along the minimum-translation vector in one step; bail out on
convergence instead of a fixed 140/18 iterations.

### 3. Scalable orthogonal routing — [#3](../../issues/3) ✅ _shipped (partial)_

Build **one shared coarse routing grid per render** and run **A\* with a binary heap** per edge against it,
instead of a fresh O(points²) visibility graph per edge. Add lane/channel offsets for parallel edges, reroute
only affected edges on drag, and spatially index the bridge/crossing pass.
**Done:** A\* with a binary min-heap (`MinHeap` in `diagram-renderer.js`) and a shared obstacle cache built once
per render. **Still outstanding:** routing is _still per-edge_ — `buildOrthogonalWaypoints` →
`buildOrthogonalGraph` builds an O(points²) visibility graph for every edge, and `renderBridges` is an
all-pairs O(H×V) segment scan. A single shared coarse grid + per-edge A\* against it, plus channel offsets,
remain future work (rolled into the perf items in Round 2).

### 4. Virtualized rendering + Web Worker layout — [#4](../../issues/4) ⚠️ _half shipped_

Mount only tables/connectors intersecting the viewport (+ margin) and recycle nodes on pan/zoom. Move layout
and routing into a **Web Worker** so large schemas don't block the main thread.
**Done:** Web Worker layout (`js/layout-worker.js`, `_calculatePositionsAsync`). **Outstanding:** virtualization
was never implemented — every table is always a DOM node and each change does a full re-render. Tracked forward
as [#23](../../issues/23).

### 5. View a single group in isolation (focus/solo mode) — [#5](../../issues/5) ✅ _shipped_ ← _explicit request_

Let the user **focus one group**: render only its tables, re-layout and fit to them, and represent cross-group
relationships as labeled boundary stubs so they aren't lost. Provide a clear "Show all" exit that restores the
prior view; optionally encode the focused group in the shareable URL.

### 6. Collapse / expand groups — [#6](../../issues/6) ✅ _shipped_

Collapse a whole group to a **single node** (name + table count); aggregate inter-group edges onto the collapsed
node; persist collapsed state. Layout/routing treat a collapsed group as one box. Together with #5 this is the
primary toolset for taming large schemas.

### 7. Minimap + fit-to-group/selection — [#7](../../issues/7) ✅ _shipped_

Add a corner **minimap** with a draggable viewport rectangle, plus fit-to-group and fit-to-selection actions.
Render the minimap from bounding boxes, not full table DOM.

### 8. Table search, filter & relationship highlighting — [#8](../../issues/8) ✅ _shipped_

A **search box** to find tables (and columns); filter to a table plus its N-hop neighbours; wire results to the
existing `highlightTable`/`clearHighlights` (`js/diagram-renderer.js:1552`).

### 9. Group-aware packing — [#9](../../issues/9) ✅ _shipped_

Seed group placement from a **group-level connectivity graph** (edge weight = FK count between groups) before the
existing force pass, and apply the #1 layered layout **within** each group instead of a `sqrt(n)` grid.

## Suggested sequencing

1. **Foundation / perf:** #2 (spatial grid) and #3 (routing) remove the O(n²) cliffs that block everything else.
2. **Layout quality:** #1 (layered layout), then #9 (group-aware packing, depends on #1).
3. **Large-schema UX:** #5 (group focus — the headline request) and #6 (collapse), then #7 (minimap) and #8 (search).
4. **Polish at scale:** #4 (virtualization + worker) once the algorithms above are in place.

## Additional suggestions (not yet ticketed)

- **Auto-pick the best layout** for the input (e.g. layered when the FK graph is mostly a DAG, packed-grid when sparse) instead of defaulting to grid.
- **Edge bundling / shared trunks** for tables with many FKs to the same parent, to cut visual clutter.
- **Manual layout lock** per table/group so hand-tuned positions survive re-layout (positions already persist in state — expose a lock flag).
- **Export the current viewport / focused group only**, not just the whole diagram (`js/export.js`).
- **Performance test fixtures**: add large synthetic schemas (50/100/200 tables) under `tests/` as layout/routing benchmarks and regression guards.
- **Incremental layout on edit** rather than full recompute, to keep large diagrams responsive while editing YAML.

---

# Round 2 — Post-implementation review (June 2026)

After Round 1 shipped (#1–#9, minus virtualization), a fresh full pass over `index.html` + `js/` + `css/`
turned up a different class of problem: not _missing layout features_, but **correctness, quality, and
finish** gaps in what's already there. The theme of Round 2 is **make the existing features trustworthy**
(exports, async edits, validation) and **lock in the algorithm work with tests** before adding more surface.

## Where the current code falls short

| Area                 | Symptom                                                                                                                                                                                                   | File                                                    | Severity      |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------- |
| SVG/PNG export       | Uses screen-space `getBoundingClientRect` → misaligned/clipped when zoomed or panned; `var(--*)` colours don't resolve in a standalone file → no colours; drops PK/FK, descriptions, collapsed/stub nodes | `js/export.js:130,188,233`                              | High (bug)    |
| Async layout         | Worker results aren't last-wins guarded — a stale layout can overwrite a newer one on rapid edits                                                                                                         | `js/app.js:181`                                         | High (bug)    |
| Render orchestration | A web of magic-number `setTimeout`s (20/50/100/150/200 ms) stands in for real DOM-ready ordering                                                                                                          | `js/diagram-renderer.js:216`, `js/app.js`               | Medium        |
| Validation           | FK _column_ existence, `cardinality` enum, duplicate column names, missing/duplicate PKs, group overlap all pass silently                                                                                 | `js/utils.js:72`                                        | Medium        |
| Test coverage        | `layout-engine.js` and `diagram-renderer.js` (the most complex, recently-rewritten modules) have **zero tests**                                                                                           | `tests/`                                                | Medium        |
| Connector routing    | Still per-edge O(points²) visibility graph + all-pairs O(H×V) bridge scan (the unfinished part of #3)                                                                                                     | `js/diagram-renderer.js:1197,1650`                      | Medium (perf) |
| Rendering            | No virtualization — every table is always a DOM node, full re-render per change (the unfinished part of #4)                                                                                               | `js/diagram-renderer.js:202`                            | Medium (perf) |
| Dead code            | `generateShareableURL` implemented but never exposed in UI; `deepClone` corrupts `Map` (`state.tableDimensions`); `VIRTUAL_RENDERING` placeholder unused; stray `console.log`                             | `js/export.js:487`, `js/utils.js:43`, `js/config.js:27` | Low           |

## Proposals

### 10. Fix SVG/PNG export under zoom/pan + restore colours & detail — [#22](../../issues/22)

Compute export geometry from canvas-local `offsetLeft/offsetTop` (matching the renderer), resolve every
`var(--*)` to a concrete colour via `getComputedStyle`, and include PK/FK markers, descriptions, collapsed-group
nodes and focus-mode stubs. Reuse existing connection `<path>`s verbatim where possible.

### 11. Virtualize off-screen tables — [#23](../../issues/23)

The unfinished half of #4. Mount only tables/connectors intersecting the viewport (+ margin), recycle nodes on
pan/zoom, gate behind `CONFIG.PERFORMANCE.VIRTUAL_RENDERING` / a table-count threshold.

### 12. Tests for layout-engine & diagram-renderer — [#24](../../issues/24)

Add jsdom suites covering Sugiyama layering, crossing minimisation, spatial-grid collision, `MinHeap`, A\*
`shortestPath`, segment-clearance and path parsing. Add 10/50/150-table fixtures as correctness + perf smoke
tests. Lift both modules above the 70% coverage threshold.

### 13. Guard async layout + replace setTimeout orchestration — [#25](../../issues/25)

Track the latest layout request id and discard stale worker results. Replace measurement-dependent timeouts
with `requestAnimationFrame` (double-rAF where a reflow is needed) so steps run _after_ their DOM is laid out.

### 14. Deeper YAML validation — [#26](../../issues/26)

Verify FK target _columns_, validate the `cardinality` enum, flag duplicate column names and missing/duplicate
PKs, and warn on tables that belong to multiple groups. Errors for structural problems, warnings for soft ones.

### 15. Cleanup pass — [#27](../../issues/27)

Wire up (or remove) `generateShareableURL`; fix `deepClone`'s `Map` handling (or drop `tableDimensions` from
state); remove the unused `VIRTUAL_RENDERING` flag; downgrade stray `console.log` so `npm run lint` is clean.

## Suggested sequencing

1. **Correctness first:** #25 (stale-layout guard) and #22 (export) — both are user-visible bugs.
2. **Lock it down:** #24 (tests) before further algorithm changes; #26 (validation) to stop silent breakage.
3. **Perf at scale:** #23 (virtualization) and the outstanding routing work from #3.
4. **Housekeeping:** #27 whenever convenient — low risk, splittable.

What I reviewed
Read every module (app.js, diagram-renderer.js, layout-engine.js, state.js, utils.js, export.js, config.js, layout-worker.js), package.json/tests, the design doc, and cross-checked against git history and the open/closed GitHub issues.

Status of the prior round (#1–#9)
All shipped except the virtualization half of #4 (only the Web Worker landed). Notably, issues #1, #2, #3, #7 are implemented in code but still marked OPEN on GitHub — they should be closed. I noted this in the design doc but didn't close them (you didn't ask, and it's reversible either way — say the word and I'll close them).

New issues created

# Title Type

#22 SVG/PNG export is wrong under zoom/pan + loses theme colours & detail bug
#23 Virtualize off-screen tables (unfinished half of #4) enhancement
#24 Add tests for layout-engine and diagram-renderer enhancement
#25 Guard against stale async layout results + replace setTimeout orchestration bug
#26 Deepen YAML validation (FK column, cardinality, duplicate cols/PKs) enhancement
#27 Wire up Share-URL, remove dead code, fix deepClone Map corruption enhancement
The two I'd treat as highest priority are user-visible bugs:

#22 — export.js uses screen-space getBoundingClientRect() (everything else moved to canvas-local offsetLeft/Top), and exports literal var(--bg-table) etc. that don't resolve in a standalone file → misaligned/colourless SVGs.
#25 — \_calculatePositionsAsync has no last-wins guard, so a stale worker layout can overwrite a newer one during rapid edits.
