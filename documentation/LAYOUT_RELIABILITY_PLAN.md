# ER Diagram Layout Reliability Plan

## Goal
Create predictable, readable ER diagram layouts that remain stable across setting changes and schema sizes.

The target user outcomes are:
- Tables stay inside their assigned groups.
- Relationship lines anchor to the correct column when column-level links are visible.
- No table-on-table overlap in normal operation.
- No duplicate key icons.
- No stray lines that appear to connect groups to tables.
- Clear detail modes (name only, name+type, with/without description/icons).
- Sensible spacing between tables and groups.
- Reduced line crossing and no lines visually hidden behind tables/groups.
- Collapsible groups and collapsible tables.
- A centered, reliable default view when diagrams load.
- Compact groups (no unnecessary empty area).

## Implementation Progress (May 2026)

Completed in code:
- Added global column visibility controls in the toolbar:
  - Columns mode: All or Key/Ref Only
  - Top X visible rows before scroll (numeric input)
- Added scroll-limited table bodies based on Top X so large tables remain visually manageable.
- Added per-table overrides in each table header:
  - Cycle column mode: Auto (inherit global) -> All -> Key/Ref Only -> Auto
  - Set per-table Top X limit (or clear to inherit global)
- Added durable persistence of per-table overrides back into YAML.
- Added renderer-side setting normalization for robust behavior with old saved preferences.
- Fixed duplicate key/ref icon rendering by removing duplicated icon text source.
- Fixed drag cursor offset by switching to world-coordinate drag math that accounts for zoom and pan.
- Fixed reset behavior by unifying zoom/pan transform state and canvas transform application.
- Added default fit-and-center after YAML load so initial view is reliably centered.
- Improved fit-to-screen to compute both zoom and pan from diagram bounds (not zoom only).
- Added explicit panning gestures:
  - drag on background
  - hold Space + drag (hand-tool style)
  - middle mouse drag
- Improved orthogonal rounded and curved connector path generation for more consistent edge direction.
- Implemented strict obstacle-aware orthogonal routing using waypoint graph pathfinding around rendered table obstacles.
- Added deterministic orthogonal fallback ordering and rounded polyline rendering over obstacle-safe routes.
- Browser-driven validation exposed a transformed-canvas coordinate bug; connector anchors and routing obstacles now use canvas-local coordinates instead of screen-space bounding boxes.
- Layout sizing now respects effective visible rows under the current detail mode, top-X limit, and key/ref-only filtering instead of raw full-column counts.
- Browser cache issues in the integrated browser were mitigated with versioned module imports so live validation reflects workspace code reliably.
- Removed table hover translate animation that caused visual line detachment from table edges.
- Increased grouped layout spacing and group refit padding to reduce touching/merged group boundaries.
- Updated optimize strategy:
  - grouped diagrams now use deterministic grouped recalculation + collision resolution
  - ungrouped optimization is constrained with spring-back and movement caps
- Improved view toggle discoverability with explicit mode labels in both header and per-table toggle.
- Added explicit pan help button and viewport tooltip guidance.

New durable YAML shape for per-table view settings:

tables:
  factors:
    description: "Main emission factors table"
    view:
      column_mode: key-ref-only        # optional: all | key-ref-only
      max_visible_columns: 8           # optional: positive integer
    columns:
      - name: factor_unit_code
        type: VARCHAR(10)
        primary_key: true

Behavior notes:
- If table-level view settings are missing, the table inherits global settings.
- If column_mode hides non-key columns, relationship routing falls back to table-level anchors when a hidden column anchor is unavailable.
- Top X does not remove data; it constrains visible height and uses a scrollbar.

Status mapping to requested enhancements:
- Top X columns with scrollbar: Implemented
- Key/ref-only mode: Implemented
- Per-table configurable behavior: Implemented
- Durable values in YAML: Implemented
- Duplicate key icons: Implemented
- Dragging offset from cursor: Implemented fix
- Reset view not working: Implemented fix
- Default view centering/fit: Implemented fix
- Panning support: Implemented
- Orthogonal/curved path inconsistencies: Improved (ongoing tuning)
- Strict obstacle-aware orthogonal routing: Implemented
- Zoom/pan-safe connector attachment: Implemented
- Visible-row-aware grouped layout sizing: Implemented
- Browser cache-busted live validation path: Implemented
- Wider-first group packing for small group counts: Implemented
- Minimum readable zoom floor for initial auto-fit: Implemented

Browser verification notes:
- Initial default zoom now opens at 25% (instead of collapsing to 10-16% in this schema).
- Group placement now favors wider distribution across the canvas and reduces extreme vertical stacking.
- Optimize layout making diagrams worse: Mitigated with stable/group-aware optimization
- Floating/unattached lines: Mitigated by removing hover translation and improving route shaping
- Group boxes touching without gaps: Improved via larger group spacing and padding
- Pan discoverability: Improved via button + hints + labels

---

## Current Pain Points (From Report + Screenshots)

1. Layout instability
- Some setting combinations push tables far apart or into awkward empty space.
- Group bounds can become too large or disconnected from table distribution.

2. Containment violations
- Tables should always remain inside their group boundary.
- Current drag/layout behavior can lead to partial escape or inconsistent bounds.

3. Routing and anchors
- Some connectors appear to start/end at group boundaries instead of table/column anchors.
- Lines can cross through dense table areas and visually compete with cards.

4. Rendering artifacts
- Duplicate key icons in some views.
- Perceived ghost lines (often stale/duplicated SVG paths or incorrect z-order/layering).

5. Too many visual modes without strict rules
- Detail options can conflict and produce unreadable cards.
- Some combinations break alignment, sizing, or spacing assumptions.

---

## Design Principles

1. Deterministic first
- Same input + same settings must produce the same layout.
- Avoid random-force layout as default for production view.

2. Constraint-driven placement
- Respect hard constraints (group containment, no overlaps, minimum spacing) before aesthetic optimization.

3. Progressive detail
- Information density should be explicit and stepped, not arbitrary.

4. Stable interactions
- Collapse/expand should preserve mental map as much as possible.

5. Defensive settings
- Invalid or risky combinations should auto-correct to safe values.

---

## Proposed Layout Architecture

### 1) Two-Level Layout Model

Level A: Group layout
- Place groups first using a deterministic pack/grid strategy.
- Inputs: group table count, estimated group size, inter-group connectivity.
- Objective: compact global arrangement with minimum group overlap and balanced whitespace.

Level B: Table layout inside each group
- Layout each group independently with strict containment.
- Use layered/grid hybrid inside group based on relationship density.
- Enforce table separation and boundary padding.

Why this helps:
- Guarantees tables stay in groups.
- Keeps groups compact and stable.
- Makes large schemas easier to scale.

### 2) Hard Constraints (Non-negotiable)

- Every table has exactly one parent container: group or ungrouped area.
- Table bounding box must be fully inside container inner bounds.
- Minimum table-to-table spacing must always hold.
- Group-to-group spacing must always hold.
- Connection endpoints must resolve to valid anchor points (column or table).

### 3) Soft Constraints (Optimization)

- Minimize line crossing.
- Minimize total edge length.
- Prefer orthogonal segments around obstacles.
- Keep related tables near each other.

---

## Connector Routing and Anchor Strategy

### 1) Anchor Selection

When column details are shown:
- FK edge starts at source FK column row center.
- FK edge ends at referenced PK/target column row center.

When compact mode hides columns:
- Fall back to table-side anchors (left/right/top/bottom by shortest valid route).

### 2) Router

Adopt obstacle-aware orthogonal routing with fallback tiers:
1. Direct orthogonal path if clear.
2. Single-bend path around nearest obstacle.
3. Multi-segment A* over coarse routing grid.

Obstacle set:
- Table cards.
- Group header zones (optional penalty vs hard block).

### 3) Visual Layering

- Draw groups at lowest layer.
- Draw connection lines above groups.
- Draw tables above lines.
- Draw labels/icons above tables.

This avoids the appearance of lines coming from groups and reduces hidden lines behind cards.

### 4) Edge De-duplication

- Normalize edge identity by tuple:
  (sourceTable, sourceColumn, targetTable, targetColumn, relationshipType)
- Enforce unique key before render.
- Log and skip duplicates in debug mode.

---

## Detail Modes (Progressive Information Density)

Define strict, named presets instead of many free-form toggles:

1. Compact
- Show: table name, key count badge.
- Hide: all columns, descriptions, type text.

2. Standard
- Show: column name + type on one line.
- Show key icons once per column (no duplicates).
- Hide descriptions.

3. Detailed
- Show: column name + type.
- Show key icons.
- Show column descriptions (optional truncation).

4. Audit
- Show full metadata, including notes/defaults where available.
- Intended for inspection, not default viewing.

Rules:
- If a mode hides columns, column-level connector anchors are disabled and table-level anchors are used.
- Icon rendering uses a single source-of-truth pass to prevent duplication.

---

## Collapse/Expand Behavior

### 1) Collapsible Table
- Collapsed table displays title row only.
- Table keeps fixed minimum width and a stable anchor box.
- Connectors reroute to table-level anchors while collapsed.

### 2) Collapsible Group
- Collapsed group displays group title with table count.
- Internal tables are hidden but state preserved.
- External edges can be:
  - Hidden in collapsed mode (default), or
  - Aggregated into group-level summary edge count badge.

### 3) Mental Map Preservation
- Expanding restores prior child table positions.
- Group origin remains stable when toggling unless overflow constraints require adjustment.

---

## Default View and Initial Framing

On load, after layout completes:
- Compute global diagram bounds from visible groups/tables.
- Apply fit-to-view with margin.
- Center viewport on diagram centroid.
- Cap initial zoom to readable range (for example 0.7 to 1.1).

Fallback behavior:
- If bounds are invalid/empty, center on origin with a safe zoom and show warning toast.

---

## Settings and Guardrails

### Recommended New Settings

Layout
- layoutMode: deterministic | hybrid
- groupPacking: compact | balanced
- tableSpacing: numeric (safe min/max)
- groupPadding: numeric (safe min/max)

Routing
- edgeRouting: orthogonal | direct
- avoidObstacles: true/false
- routeGridSize: numeric
- preferColumnAnchors: true/false

Detail
- detailPreset: compact | standard | detailed | audit
- showDescriptions: auto/true/false
- iconStyle: minimal | full

Interaction
- collapseBehavior: preserve | compact
- lockTablesToGroups: true/false (default true)

### Guardrail Rules

- Reject or auto-adjust setting combinations that violate constraints.
- Keep all spacing values within tested ranges.
- If routing fails, fallback to safe direct line and log reason.

---

## Implementation Plan (Phased)

## Phase 0: Baseline and Diagnostics (Short)

Deliverables:
- Add debug overlay for bounds, anchors, and edge endpoints.
- Add edge identity logging and duplicate detection.
- Add layout stats panel (overlap count, out-of-group count, crossing estimate).

Success criteria:
- Can reproduce and measure each reported failure type.

## Phase 1: Reliability Core

Deliverables:
- Enforce hard constraints: containment, spacing, no overlaps.
- Introduce two-level layout (group then table-in-group).
- Add deterministic seeding/order to remove random drift.

Success criteria:
- Zero out-of-group tables in test corpus.
- Zero table overlaps after layout stabilization.

## Phase 2: Routing and Anchors

Deliverables:
- Column-aware anchors in Standard/Detailed/Audit modes.
- Obstacle-aware orthogonal routing with fallback tiers.
- Strict z-layer ordering for groups/edges/tables.

Success criteria:
- No group-origin ghost lines.
- Significant reduction in line crossing metric.

## Phase 3: Detail Modes and Icon Correctness

Deliverables:
- Replace ad-hoc detail toggles with strict presets.
- Single-pass icon rendering logic and dedupe.
- One-line column format: "name : type" in Standard mode.

Success criteria:
- No duplicate key icons in any preset.
- Stable table sizing across presets.

## Phase 4: Collapse/Expand and View Defaults

Deliverables:
- Collapsible tables and groups with persisted state.
- Fit-and-center default viewport logic.
- Compact-group shrink pass after any collapse/layout change.

Success criteria:
- Expand/collapse does not break containment or routing.
- Initial load always centers a complete visible diagram.

## Phase 5: Polish and Performance

Deliverables:
- Incremental reroute on drag (only affected edges).
- Cached obstacle grid for larger schemas.
- Optional crossing minimization refinement pass.

Success criteria:
- Smooth interaction on medium/large diagrams.
- No visual regression under stress scenarios.

---

## Testing Strategy

### 1) Deterministic Snapshot Tests
- Given schema + settings, assert stable table/group coordinates.
- Validate no overlap and no out-of-group boxes.

### 2) Property-Based Layout Tests
- Generate random schema variants.
- Assert hard constraints always hold.

### 3) Routing Integrity Tests
- Every edge endpoint resolves to expected anchor target.
- No null/NaN coordinates.

### 4) Visual Regression Tests
- Capture canonical diagrams in all presets.
- Compare against baseline for shifts/artifacts.

### 5) Interaction Tests
- Collapse/expand, drag, and mode switching preserve state and readability.

---

## Definition of Done

A release is complete when:
- Tables never escape groups when group lock is enabled.
- No table overlap after layout settle.
- No duplicate key icons.
- No stray group-to-table connector artifacts.
- Standard mode renders "name : type" on one line reliably.
- Default load gives centered, readable full-diagram view.
- Collapse/expand is stable and stateful.
- Settings are guarded against known bad combinations.

---

## Risks and Mitigations

Risk: Router complexity increases CPU cost.
Mitigation: coarse grid + incremental reroute + caching.

Risk: Compact groups may increase crossing.
Mitigation: run crossing-aware refinement after shrink.

Risk: Too many settings can confuse users.
Mitigation: presets first, advanced settings behind an "Advanced" panel.

Risk: Legacy saved states conflict with new constraints.
Mitigation: migration pass with warnings and auto-corrections.

---

## Suggested Immediate Next Steps

1. Instrument current renderer with diagnostics to confirm root causes of duplicate icons and ghost lines.
2. Implement Phase 1 constraints (containment, spacing, overlap prevention) before adding more visual options.
3. Introduce strict detail presets and remove conflicting toggle combinations.
4. Ship collapse/expand only after routing fallback behavior is in place.
5. Build a small benchmark corpus from your problem schemas/screenshots and run it in CI.
