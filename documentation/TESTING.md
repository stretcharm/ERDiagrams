# ER Diagram Viewer — Manual Test Checklist

Run `npm start` (or `python -m http.server 8000`) and open http://localhost:8000 before testing.

---

## 1. Basic Diagram Load

| #   | Action                                                                | Expected                                           |
| --- | --------------------------------------------------------------------- | -------------------------------------------------- |
| 1.1 | Open app fresh                                                        | Sample diagram renders with tables and connections |
| 1.2 | Open **Menu → Sample** → **Load Sample**                              | Diagram reloads with the multi-group sample        |
| 1.3 | Open **Menu → Load YAML**, paste a valid YAML, click **Load Diagram** | Diagram updates                                    |
| 1.4 | Paste invalid YAML in the modal                                       | Error toast appears; diagram unchanged             |

---

## 2. YAML Live Editor (Toggle Editor)

| #   | Action                               | Expected                              |
| --- | ------------------------------------ | ------------------------------------- |
| 2.1 | **Menu → Toggle Editor**             | Split-view editor panel slides in     |
| 2.2 | Edit YAML in the panel; wait ~600 ms | Diagram updates live                  |
| 2.3 | Introduce a syntax error             | Editor status shows red error message |
| 2.4 | Click **Copy** in editor header      | Clipboard contains the current YAML   |
| 2.5 | Close editor with ✕                  | Panel collapses, diagram fills space  |

---

## 3. Layout Types

| #    | Action                                  | Expected                                               |
| ---- | --------------------------------------- | ------------------------------------------------------ |
| 3.1  | **Menu → Layout: Grid**                 | Tables arranged in a grid                              |
| 3.2  | **Menu → Layout: Circular**             | Tables arranged in a circle                            |
| 3.3  | **Menu → Layout: Hierarchical**         | Tables arranged in FK-dependency layers (Sugiyama)     |
| 3.3a | **Menu → Layout: Hierarchical (ELK)**   | Layered layout with group blocks; ELK fetched only now |
| 3.4  | Switch spacing: Compact / Normal / Wide | Table separation changes                               |
| 3.5  | Click **⚡ Optimize**                   | Force-directed pass tightens overlapping tables        |

---

## 4. Table Search & Filter (Issue #8)

| #   | Action                                          | Expected                                                                                  |
| --- | ----------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 4.1 | Type a table name in the search box             | Matching table(s) highlighted; others dimmed                                              |
| 4.2 | Press **Enter** repeatedly                      | Cycles through matches; count badge updates                                               |
| 4.3 | Click **Neighbours** button                     | Only searched table and its direct FK neighbours remain visible                           |
| 4.4 | Click **✕** or press **Esc**                    | Search cleared; full diagram restored                                                     |
| 4.5 | Search for a name that doesn't exist            | Count badge shows "0 / 0"; no crash                                                       |
| 4.6 | Search for a column name (e.g. `email`)         | Tables with that column match; the column row is highlighted and named in the count badge |
| 4.7 | Search `col:id`, `type:varchar` or `table:user` | Only column names, column types or table names are matched                                |

---

## 5. Spatial-Grid Collision Perf (Issue #2)

| #   | Action                         | Expected                                   |
| --- | ------------------------------ | ------------------------------------------ |
| 5.1 | Load a diagram with 30+ tables | Layout completes without freezing the page |
| 5.2 | Click **⚡ Optimize**          | Positions update without long pause        |

_(No visible UI change — this is a performance regression check.)_

---

## 6. Group Solo / Focus Mode (Issue #5)

| #   | Action                                         | Expected                                                                                    |
| --- | ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 6.1 | Load a diagram with multiple groups            | Each group header shows a **⊙** button                                                      |
| 6.2 | Click **⊙** on a group                         | Only that group's tables shown; stub nodes for cross-group FK targets; focus banner appears |
| 6.3 | Click **← Back to full diagram** in the banner | Full diagram restores; zoom/pan returns                                                     |
| 6.4 | Click **⊙** → zoom/pan → click back            | Zoom and pan are restored to pre-focus state                                                |

---

## 7. Group Collapse / Expand (Issue #6)

| #   | Action                           | Expected                                                            |
| --- | -------------------------------- | ------------------------------------------------------------------- |
| 7.1 | Load a diagram with groups       | Each group header shows a **▼** button                              |
| 7.2 | Click **▼** on a group           | Group collapses to a single compact node showing table count        |
| 7.3 | Click the collapsed node's **▼** | Group expands back to full view                                     |
| 7.4 | Collapse multiple groups         | FK connections between collapsed groups still render as single edge |

---

## 8. Minimap + Fit-to-Group (Issue #7)

| #   | Action                                | Expected                                        |
| --- | ------------------------------------- | ----------------------------------------------- |
| 8.1 | Load a diagram                        | Minimap appears in bottom-right corner          |
| 8.2 | Pan/zoom the main canvas              | Minimap viewport rectangle updates in real time |
| 8.3 | Drag the rectangle inside the minimap | Main canvas pans to match                       |
| 8.4 | Click **⊡** on a group header         | View zooms/pans to fit just that group          |

---

## 9. A\* Routing with MinHeap (Issue #3)

| #   | Action                                        | Expected                                                                  |
| --- | --------------------------------------------- | ------------------------------------------------------------------------- |
| 9.1 | Load a diagram with overlapping tables        | Connection paths route _around_ table bodies without passing through them |
| 9.2 | Drag a table so it overlaps a connection path | Path reroutes on next render                                              |
| 9.3 | Switch line style in Settings                 | Straight / curved paths switch correctly                                  |

_(Performance: connections on a 30-table diagram should render in under 500 ms.)_

---

## 10. Sugiyama Layered Layout (Issue #1)

| #    | Action                                                   | Expected                                                         |
| ---- | -------------------------------------------------------- | ---------------------------------------------------------------- |
| 10.1 | **Menu → Layout: Hierarchical** on a multi-table diagram | Tables arranged in FK dependency layers (parents above children) |
| 10.2 | Diagram with a FK cycle                                  | No crash; cycle broken, diagram still renders                    |
| 10.3 | Single table (no FKs)                                    | Rendered as single node                                          |

---

## 11. Group-Aware Packing (Issue #9)

| #    | Action                                                       | Expected                                                           |
| ---- | ------------------------------------------------------------ | ------------------------------------------------------------------ |
| 11.1 | Load a diagram where Group A has heavy FK traffic to Group B | Groups A and B appear adjacent (not separated by unrelated groups) |
| 11.2 | Diagram with only 2 groups                                   | Layout unchanged (≤ 2 groups bypass the sort)                      |

_(Verify by checking that groups with cross-group FK relationships share an edge in the grid.)_

---

## 12. Web Worker Layout (Issue #4)

| #    | Action                                                                  | Expected                                                         |
| ---- | ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 12.1 | Open browser DevTools → Application → Service Workers / Workers         | A `layout-worker.js` worker appears while a layout is computing  |
| 12.2 | Load a large diagram (20+ tables)                                       | Page UI remains responsive (scroll, hover) while layout computes |
| 12.3 | Rapidly switch layout type (Grid → Circular → Grid)                     | No crash; final layout matches the last selection                |
| 12.4 | Test in a browser that blocks module workers (e.g. some older Chromium) | Falls back silently to sync layout; no error shown to user       |

---

## 13. Export

| #    | Action         | Expected                                                     |
| ---- | -------------- | ------------------------------------------------------------ |
| 13.1 | **Menu → PNG** | PNG file downloaded                                          |
| 13.2 | **Menu → SVG** | SVG file downloaded                                          |
| 13.3 | **Menu → SQL** | SQL DDL file downloaded with correct CREATE TABLE statements |

---

## 14. SQL Import

| #    | Action                                                     | Expected                            |
| ---- | ---------------------------------------------------------- | ----------------------------------- |
| 14.1 | **Menu → Import SQL**, paste valid CREATE TABLE statements | Diagram renders the imported schema |
| 14.2 | Import SQL with FK REFERENCES                              | FK connections appear               |

---

## 15. Themes & Settings

| #    | Action                                                | Expected                                       |
| ---- | ----------------------------------------------------- | ---------------------------------------------- |
| 15.1 | Switch theme (Dark / Light / Forest / Ocean / Sunset) | Theme applies immediately                      |
| 15.2 | Open **⚙️ Settings** → change Detail Mode to Simple   | Tables show condensed view                     |
| 15.3 | Change Column Mode to Key/Ref Only                    | Only PK and FK columns shown                   |
| 15.4 | Refresh page                                          | Theme, layout, and YAML persist (localStorage) |

---

## 16. Navigation

| #    | Action                  | Expected                        |
| ---- | ----------------------- | ------------------------------- |
| 16.1 | Scroll wheel on canvas  | Zoom in/out centred on cursor   |
| 16.2 | Drag empty canvas space | Pans the diagram                |
| 16.3 | Hold Space + drag       | Also pans                       |
| 16.4 | Middle-mouse drag       | Also pans                       |
| 16.5 | Drag a table            | Table moves; connections follow |
| 16.6 | Click **🔄 Reset**      | View resets to fit all tables   |
| 16.7 | Press **Ctrl+Z**        | Last table drag undone          |

---

## Known Limitations / Non-Goals

- Web Worker fallback is silent; there is no user-visible indicator when sync mode is active.
- Collapsed group stub connections do not currently show FK cardinality labels.
- Minimap does not update during drag (updates on mouseup).
