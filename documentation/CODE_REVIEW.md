# ER Diagram Viewer - Full Design + Code Review

Date: 2026-05-22  
Scope reviewed:
- Spec/design docs: `documentation/design.md`, `documentation/PROPOSAL.md`, `documentation/IMPLEMENTATION_COMPLETE.md`, `documentation/IMPROVEMENTS_SUMMARY.md`
- Vanilla app: `index.html`, `css/styles.css`, `js/*.js`, `tests/*.test.js`
- React subproject: `er-diagram-viewer/*`

## Executive Summary

The vanilla app has a strong modular baseline and many useful features, but there are several correctness and quality gaps that currently block a "production-ready" assessment:

1. SVG export wiring can become stale after re-renders.
2. Drag handlers are repeatedly registered, causing duplicated global listeners and potential performance degradation.
3. Fit-to-screen is incomplete (zoom only, no pan centering).
4. SQL export drops schema semantics (ignores `not_null`, FK actions from source).
5. Tooling quality gate is currently red (`npm test`, `npm run lint`, React build all fail).

## Findings (Prioritized)

### Critical

1. **Export SVG uses a potentially stale SVG reference after renderer clears/recreates canvas**  
Evidence:
- `js/app.js:111` initializes `exportManager` with `#connections` once.
- `js/diagram-renderer.js:107` clears `canvas.innerHTML`.
- `js/diagram-renderer.js:108` creates a new SVG layer.
Impact:
- Export behavior may drift from the currently rendered diagram (especially after re-render cycles), because the exporter is not re-bound to the latest SVG root.
Recommendation:
- Keep a single persistent SVG node and only clear children, or update `exportManager` with the new `svgLayer` each render.

2. **Global mousemove/mouseup listeners are added repeatedly via `makeDraggable()`**  
Evidence:
- `js/app.js:386` and `js/app.js:548` call `makeDraggable()` after reload paths.
- `js/app.js:724` adds `document.addEventListener('mousemove', ...)`.
- `js/app.js:740` adds `document.addEventListener('mouseup', ...)`.
Impact:
- Repeated loads can stack listeners, causing duplicate work, jittery drag behavior, and memory/performance degradation over time.
Recommendation:
- Register document-level drag listeners once during app init, and only refresh per-table `mousedown` bindings (or use delegated events).

3. **State history stores heavy/unsafe state snapshots including renderer table objects**  
Evidence:
- `js/app.js:381` and `js/app.js:545` push `Array.from(diagramRenderer.tables.values())` into state.
- `js/state.js:102` saves history by default.
- `js/state.js:185` deep clones entire state for history snapshots.
Impact:
- History snapshots become large and can include non-serializable runtime objects, degrading performance and increasing risk of clone/GC issues.
Recommendation:
- Keep app state serializable and minimal (table names/positions/relations only), and avoid storing DOM-adjacent runtime structures in history.

### High

4. **Fit-to-screen implementation does not center content (zoom-only)**  
Evidence:
- `js/app.js:874` computes bounds and zoom.
- `js/app.js:901` applies only `this.setZoom(newZoom)`.
Impact:
- "Fit" may still leave content out of view when diagram is offset; behavior contradicts user expectation and docs.
Recommendation:
- Compute pan offsets to center the bounding box in viewport after zoom.

5. **SQL export loses schema intent from parsed input**  
Evidence:
- Parser preserves actions in YAML conversion (`js/sql-parser.js:681`).
- Export hardcodes FK actions (`js/export.js:391`, `js/export.js:392`).
- Export applies `NOT NULL` only for PKs (`js/export.js:341`) and ignores `column.not_null`.
Impact:
- Round-tripping SQL -> YAML -> SQL is lossy and can change database behavior.
Recommendation:
- Respect `not_null`, `default`, and FK `on_delete`/`on_update` values during SQL generation.

6. **Automated quality checks currently fail**  
Evidence:
- `npm test`: failed in `tests/utils.test.js` (touching rectangle expectation and quote-escaping expectation mismatch).
- `npm run lint`: 21 errors, 4 warnings across core files.
- React subproject build (`er-diagram-viewer`): TypeScript/JSX config errors.
Impact:
- Regressions can slip through; CI-like confidence is low.
Recommendation:
- Make tests/lint/build green and enforce as required checks before release.

7. **React subproject is not buildable in current state**  
Evidence:
- `er-diagram-viewer/package.json:8` runs `tsc && vite build`.
- `er-diagram-viewer/src/main.tsx:4` imports `./App.jsx`.
- `er-diagram-viewer/tsconfig.json` lacks JSX compiler option; build errors confirm this.
Impact:
- Secondary app is effectively non-deployable and can confuse contributors.
Recommendation:
- Either complete and stabilize this subproject or archive/remove it from active scope.

### Medium

8. **HTML head contains malformed title markup**  
Evidence:
- `index.html:9` has `<title>ER Diagram Viewer</title></title>`.
Impact:
- Invalid markup; low direct runtime risk but indicates QA gaps.
Recommendation:
- Remove the extra closing tag.

9. **Test strategy for SQL parser does not test production parser module**  
Evidence:
- `tests/sql-parser.test.js:11` explicitly uses a minimal reimplementation.
- `tests/sql-parser.test.js:12` defines `class SQLParserTest` instead of importing real parser.
Impact:
- High risk of false confidence; production parser can regress while tests still pass.
Recommendation:
- Refactor Jest ESM setup and test `js/sql-parser.js` directly.

10. **Visual icon duplication risk for PK/FK indicators**  
Evidence:
- Renderer injects icon text (`js/diagram-renderer.js:365`, `js/diagram-renderer.js:373`).
- CSS also injects pseudo-element icons (`css/styles.css:619`, `css/styles.css:623`).
Impact:
- Potential duplicated icons/inconsistent visuals across browsers/themes.
Recommendation:
- Choose either DOM text icons or CSS pseudo-element icons, not both.

11. **Dependency and lint hygiene issues suggest dead/unused code paths**  
Evidence:
- Unused imports/vars reported in `js/app.js`, `js/sql-parser.js`, `js/layout-engine.js`, `js/diagram-renderer.js`.
Impact:
- Harder maintenance, harder reasoning about active behavior.
Recommendation:
- Clean dead code, align ESLint config for globals (`jsyaml`, `html2canvas`) or migrate to explicit module imports.

### Low

12. **Documentation claims overstate implementation status**  
Evidence:
- `documentation/IMPLEMENTATION_COMPLETE.md:187` says testing is complete.
- `documentation/IMPLEMENTATION_COMPLETE.md:202` states 70%+ coverage target.
- Current checks are red (tests/lint/build failures).
Impact:
- Misleading status for stakeholders and contributors.
Recommendation:
- Update docs to reflect actual status and open issues.

## Spec vs Implementation Gaps

Compared with the redesign proposal (`documentation/PROPOSAL.md`), major gaps remain:

1. No production-grade two-way editing model (diagram edits do not fully map to schema-level editing operations).
2. No robust file-system project workflow (open/save/recent/dirty-state behavior is partial).
3. Search/filter, views, and annotations are mostly absent or "structure ready" rather than delivered.
4. SQL import/export exists but is not yet semantically complete (constraints/actions/round-trip fidelity).

## Improvement Plan (Recommended)

### Phase 1 (Stabilization, 1-2 sprints)

1. Fix listener lifecycle and SVG export reference consistency.
2. Fix fit-to-screen pan centering.
3. Make `npm test`, `npm run lint`, and React build green.
4. Remove malformed HTML and low-hanging lint issues.

### Phase 2 (Data Fidelity, 1 sprint)

1. Preserve and export full FK actions and nullability/default semantics.
2. Add round-trip tests: SQL -> YAML -> SQL snapshot comparisons.
3. Replace SQL parser test reimplementation with tests against actual module.

### Phase 3 (Product Completeness, 2+ sprints)

1. Complete editor UX (table/column/relationship authoring with transactional undo/redo).
2. Deliver file management workflow (open/save/recent/dirty indicator).
3. Wire search/filter and add integration/e2e tests for major workflows.

## Verification Run Log

Commands executed during review:

1. `npm test` (workspace root) -> **failed**
2. `npm run lint` (workspace root) -> **failed**
3. `npm run build` (`er-diagram-viewer`) -> **failed**

---

Overall assessment: **promising architecture, but quality gates and several core behaviors need correction before claiming full completion**.
