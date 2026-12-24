# ER Diagram Viewer

A modern, interactive web-based application for visualizing Entity-Relationship (ER) diagrams from YAML data models. Built with vanilla JavaScript, featuring a modular architecture, multiple themes, and powerful export capabilities.

## 🌟 Features

### Core Functionality

- **Dynamic ER Diagram Rendering**: Visualize database schemas from YAML with tables, relationships, and groups
- **Interactive Drag & Drop**: Reposition tables and groups with smooth animations
- **Multiple Themes**: Dark, Light, Forest, Ocean, and Sunset themes with automatic detection
- **Flexible Layouts**: Grid, Circular, and Hierarchical layout algorithms, plus an optional Hierarchical (ELK) layout powered by [elkjs](https://github.com/kieler/elkjs)
- **Smart Collision Detection**: Automatic prevention of table overlaps
- **Relationship Visualization**: Multiple line styles (Curved, Orthogonal, Straight) with cardinality labels

### Advanced Features

- **Export Capabilities**:
    - PNG images (high resolution)
    - SVG vector graphics
    - SQL DDL (PostgreSQL, MySQL, SQLite, SQL Server)
    - DBML (dbdiagram.io)
    - PlantUML (entity notation)
    - Data dictionary (Markdown or standalone HTML, grouped by `groups`)
    - YAML downloaded (named after the diagram) or copied to the clipboard
    - Shareable links with the diagram compressed into the URL fragment
- **SQL Import**: Paste `CREATE TABLE` / `ALTER TABLE` DDL (PostgreSQL, MySQL, SQLite or SQL Server, including `GO` batches and quoted/bracketed/schema-qualified names) to generate the YAML
- **DBML Import**: Paste DBML to generate the YAML (tables, columns, inline and standalone refs, TableGroups, Notes, indexes and enums; the Project note becomes the schema `description`)
- **Search & Filter**: Find tables by name, column or description (narrow with `table:`, `col:` or `type:`) and dim the rest, or narrow to a table's FK neighbours
- **Schema Issues Panel**: `⚠ Issues (N)` lists FKs to missing tables/columns, tables without a primary key, orphan tables and FK/referenced-column type mismatches (case, length/precision and aliases like `INT`/`INTEGER`/`SERIAL` are ignored); click an issue to jump to the table
- **Join Path Finder**: `🧭 Find join path` in the menu picks two tables, highlights the shortest FK path between them (other tables and connectors are dimmed) and generates the `SELECT … JOIN … ON …` SQL with a Copy button; with several FKs between the same two tables the first declared one is used
- **Schema Diff**: `⇄ Compare schema` in the menu loads a base (old) version as YAML, SQL DDL, Mermaid or DBML (paste or pick a file) and compares the current diagram against it: added and changed tables/columns are highlighted on the diagram, a summary lists every change (including removed tables and columns), and a draft `ALTER` migration script for the last-used SQL dialect can be copied
- **Minimap**: Overview of the whole diagram with the current viewport; click or drag to navigate
- **Group Focus & Collapse**: Focus on a single group, or collapse groups to a compact pill
- **State Management**: Undo/redo support with history tracking
- **Auto-save**: Automatic saving of diagram state to localStorage
- **Layout Optimization**: Force-directed algorithm to minimize connection lengths
- **Keyboard Shortcuts**: Comprehensive keyboard navigation
- **Accessibility**: ARIA labels, keyboard navigation, screen reader support
- **Responsive Design**: Works on desktop, tablet, and mobile devices

### View Modes

- **Detailed View**: Shows all field information including types and descriptions
- **Simple View**: Compact view showing only field names and keys
- **Group Visualization**: Visual grouping of related tables with collapsible regions

## 🚀 Getting Started

### Prerequisites

- A modern web browser (Chrome, Firefox, Safari, Edge)
- A local web server. The app uses ES modules, which browsers will not load from `file://`

### Installation

1. **Clone or download the repository**:

```bash
git clone <repository-url>
cd ERDiagrams
```

2. **Serve the application**:

```bash
# Using Python 3
python -m http.server 8000

# Using Node.js
npm install
npm start
```

3. **Open in browser**:
   Navigate to `http://localhost:8000` (or the appropriate port)

### Quick Start

1. Click **"Open file…"** to open a `.yml`, `.sql`, `.dbml` or `.mmd` file, **"Load YAML"** to paste your schema, or **"Import SQL"** to paste DDL
2. Or click **"Sample"** to load example data
3. Drag tables to rearrange them
4. Use zoom controls or mouse wheel to zoom in/out
5. Press `?` to see keyboard shortcuts
6. Export your diagram using the export buttons

## 📖 Usage

### Loading YAML Data

Click the "Load YAML" button and paste your YAML schema. The schema should follow this format:

```yaml
groups:
    group_name:
        name: 'Display Name'
        tables: ['table1', 'table2']
        color: '#4a9eff'

tables:
    table_name:
        description: 'Table description'
        columns:
            - name: column_name
              type: VARCHAR(255)
              primary_key: true
              description: 'Column description'
            - name: foreign_key_column
              type: INTEGER
              foreign_key:
                  table: referenced_table
                  column: referenced_column
                  cardinality: 'many-to-one'
```

### Keyboard Shortcuts

| Key                       | Action                       |
| ------------------------- | ---------------------------- |
| `+` or `=`                | Zoom in                      |
| `-`                       | Zoom out                     |
| `0`                       | Reset zoom to 100%           |
| `F`                       | Fit diagram to screen        |
| `O`                       | Optimize layout              |
| `V`                       | Toggle detailed/simple view  |
| `E`                       | Toggle the YAML editor       |
| `Ctrl+Z`                  | Undo                         |
| `Ctrl+Y` / `Ctrl+Shift+Z` | Redo                         |
| `Ctrl+S`                  | Save YAML (see below)        |
| `?`                       | Show/hide keyboard shortcuts |
| `Esc`                     | Close modals and dialogs     |

`Ctrl+S` writes the YAML back to the file you opened with **Open file…** in browsers that support the File System Access API (Chromium-based ones); otherwise, or when the diagram came from anywhere else, it downloads the YAML, named after the diagram. **Copy YAML** in the menu (and the editor's Copy button) still copies it to the clipboard.

### Mouse Controls

- **Drag table**: Click and drag any table to reposition
- **Pan canvas**: Click and drag on empty space
- **Zoom**: Use zoom buttons, the mouse wheel or a trackpad pinch (zoom follows the cursor)
- **Table header icons**: Toggle detailed/simple view, column mode and row limit for that table
- **Visual editing**: Double-click empty canvas to add a table; hover a table for ✎ edit, ¶ description and × delete, or a column for ✎ edit, × delete and ⇢ drag-to-add a foreign key; the table editor changes names, types, keys, defaults, descriptions, foreign keys and column order; **+** in a header adds a column; ▣ above a table moves it to a group or creates one (**Group** by the search box does it for every match), and hovering a group's title shows ✎ rename, a colour picker and × delete. Edits are written into the YAML in place (comments kept), one undo step each — see [YAML_FORMAT.md](documentation/YAML_FORMAT.md#editing-tables-and-columns-on-the-diagram)

## 🏗️ Architecture

### Project Structure

```
ERDiagrams/
├── index.html              # Main HTML file
├── css/
│   └── styles.css          # All styling and themes
├── js/
│   ├── app.js              # Main application controller
│   ├── config.js           # Configuration and constants
│   ├── state.js            # State management with history
│   ├── utils.js            # Utility functions
│   ├── layout-engine.js    # Layout algorithms
│   ├── layout-worker.js    # Web Worker that runs layout off the main thread
│   ├── diagram-renderer.js # SVG and DOM rendering
│   ├── export.js           # Export functionality
│   ├── dbml.js             # DBML import/export
│   ├── plantuml.js         # PlantUML export
│   ├── data-dictionary.js  # Markdown/HTML data dictionary export
│   └── sql-parser.js       # SQL DDL → YAML import
├── tests/                  # Jest test suites
├── samples/                # Example schemas (adventureworks, chinook, Festive50, musicbrainz, northwind, omop, scott)
├── documentation/          # YAML format reference and other docs
├── sample_er.yml           # Reference YAML
└── README.md               # Documentation
```

### Module Overview

#### `config.js`

- Application constants (zoom limits, table sizes, etc.)
- Theme palettes (a copy of the CSS values, used by the contrast tests)
- Sample data

#### `state.js`

- Centralized state management using observer pattern
- Undo/redo functionality with history tracking
- localStorage persistence
- State validation

#### `utils.js`

- YAML validation
- Helper functions (debounce, throttle, etc.)
- DOM utilities
- Geometric calculations
- Toast notifications

#### `layout-engine.js`

- Grid layout algorithm
- Circular layout algorithm
- Hierarchical layout (Sugiyama-style layering with crossing reduction)
- Collision detection and resolution
- Force-directed optimization

#### `diagram-renderer.js`

- SVG path generation for connections
- Table and group rendering
- Connection point calculation
- Relationship highlighting
- View mode management

#### `layout-worker.js`

- Runs layout calculation in a Web Worker so large diagrams don't block the UI
- Loads the vendored ELK library (`vendor/elkjs/`) only when the Hierarchical (ELK) layout is selected; falls back to Hierarchical if ELK cannot load or run

#### `elk-layout.js`

- Maps tables, groups (compound nodes) and FKs to an ELK layered graph and ELK's result back to table positions

#### `export.js`

- PNG export (requires html2canvas)
- SVG export with embedded styles
- SQL DDL generation for multiple dialects
- Shareable URL generation

#### `sql-parser.js`

- Parses SQL DDL (`CREATE TABLE`, `ALTER TABLE`) into the YAML schema
- Detects PostgreSQL, MySQL or SQLite syntax and handles SQL Server scripts

#### `app.js`

- Main application initialization
- Event handling
- Module coordination
- User interaction management

## 🎨 Customization

### Adding New Themes

Themes are plain CSS. Add a `[data-theme="mytheme"]` block to `css/styles.css` that overrides the custom properties, for example:

```css
[data-theme='mytheme'] {
    --bg-primary: #your-color;
    --bg-secondary: #your-color;
    /* ... other colors */
}
```

Then add the option to the theme selector in `index.html`, and add the same colours to `THEMES` in `js/config.js` so the contrast tests cover the new theme.

### Custom Layout Algorithms

Extend the `LayoutEngine` class in `js/layout-engine.js`:

```javascript
calculateCustomLayout(tableNames, tablesData) {
  // Your algorithm here
  return positions;
}
```

### Styling

All styles are in `css/styles.css` using CSS custom properties (variables) for easy theming.

## 🔧 Configuration

Key configuration options in `js/config.js`:

```javascript
export const CONFIG = {
    CANVAS: {
        DEFAULT_ZOOM: 1,
        MIN_ZOOM: 0.1,
        MAX_ZOOM: 3,
        ZOOM_STEP: 0.1,
    },
    TABLE: {
        DEFAULT_WIDTH: 280,
        DEFAULT_HEIGHT: 250,
        PADDING: 30,
    },
    PERFORMANCE: {
        DEBOUNCE_DELAY: 50,
        CACHE_ENABLED: true,
        VIRTUAL_RENDERING: false, // force virtualization on
        VIRTUAL_RENDERING_THRESHOLD: 60, // auto-enable above this many tables
    },
};
```

## 📊 YAML Schema Specification

### Tables

- **Required**: `columns` (array)
- **Optional**: `description` (string)

### Columns

- **Required**: `name`, `type`
- **Optional**: `primary_key`, `foreign_key`, `description`, `unique`, `auto_increment`, `not_null`, `default`

### Foreign Keys

- **Required**: `table`, `column`
- **Optional**: `cardinality` (one-to-one, one-to-many, many-to-one, many-to-many), `on_delete`, `on_update`

See [documentation/YAML_FORMAT.md](documentation/YAML_FORMAT.md) for the full specification.

### Groups

- **Required**: `name`, `tables` (array)
- **Optional**: `color` (hex color)

## 🚀 Advanced Features

### State Persistence

The application automatically saves your work to localStorage:

- Every diagram you open or import, with its table positions, zoom and pan
- User preferences

The button next to the title shows the open diagram's name and lists **My diagrams**: open, rename, duplicate or delete them. Opening or importing something adds a diagram and leaves the others alone (only the untouched sample is replaced). They are stored in this browser only, so download the YAML for a copy elsewhere. Exported files are named after the diagram.

### Export Options

**PNG Export**:

- High-resolution rendering
- Transparent background option
- Requires html2canvas library
- The whole diagram at 1x, 2x or 4x whatever the zoom, with an optional transparent background; the size is lowered for diagrams too big for the browser

**SVG Export**:

- Vector graphics for perfect scaling
- Embedded styles
- Supports all themes

**SQL Export**:

- PostgreSQL, MySQL, SQLite and SQL Server dialects (picker remembers your choice)
- Table and column descriptions emitted as comments (`COMMENT ON`, MySQL `COMMENT`, SQL Server `MS_Description`, `--` for SQLite)
- CREATE TABLE statements
- Foreign key constraints
- Indexes for foreign keys

### Shareable URLs

**Copy Link** generates a URL with the diagram embedded. The YAML is compressed and stored in the `#data=` fragment, so it is never sent to a server. Very large diagrams may produce links too long for some apps; a warning is shown when that happens.

**Load from a URL (`?src=`)** keeps a link short and always current. Open the viewer with `?src=<url>` and it fetches the schema from that URL on load, for example a raw GitHub file linked from a README:

```
https://your-viewer.example/?src=https://raw.githubusercontent.com/you/repo/main/schema.yml
```

- The file is routed by its extension: `.yml`/`.yaml` as YAML, `.sql`, `.dbml`, `.mmd`/`.mermaid` through the matching importer (anything else is detected from its content). The text goes through the same validation as any other import.
- Only `https:` URLs are accepted, and the server must allow cross-origin requests (CORS); raw.githubusercontent.com does. Requests time out after 10 seconds and files over 2 MB are refused. Failures show an error toast and the last open diagram (or the sample) loads as usual.
- The fetched schema is added to **My diagrams** and opened; diagrams already saved in your browser are kept. The same goes for `#data=` share links.
- A `#data=` share link takes precedence over `?src=` when both are present.

## 🎯 Performance Optimization

- **Caching**: Table dimensions are cached to avoid recalculation
- **Debouncing**: Relationship redrawing is debounced for smooth performance
- **Collision Detection**: Spatial-grid broad phase, so each pass checks only nearby tables
- **Virtual Rendering**: Turns on automatically above 60 tables; only tables near the viewport are mounted
- **Web Worker Layout**: Layout runs off the main thread

## 🌐 Browser Compatibility

- Chrome/Edge: ✅ Full support
- Firefox: ✅ Full support
- Safari: ✅ Full support
- Mobile browsers: ✅ Basic support

## ♿ Accessibility

- ARIA labels on all interactive elements
- Keyboard navigation support
- Screen reader compatible
- Focus indicators
- High contrast mode support
- Reduced motion respect

## 🐛 Troubleshooting

### Diagram doesn't render

- Check browser console for errors
- Validate your YAML syntax
- Ensure all referenced tables exist

### Export not working

- PNG export requires the html2canvas library
- Check browser console for errors
- Some browsers may block downloads

### Performance issues

- Reduce the number of tables
- Use simple view mode
- Disable auto-save temporarily

## 📝 Example YAML

See the built-in sample data or use this minimal example:

```yaml
tables:
    users:
        description: 'User accounts'
        columns:
            - name: id
              type: INTEGER
              primary_key: true
            - name: email
              type: VARCHAR(255)
              unique: true

    posts:
        description: 'User posts'
        columns:
            - name: id
              type: INTEGER
              primary_key: true
            - name: user_id
              type: INTEGER
              foreign_key:
                  table: users
                  column: id
                  cardinality: 'many-to-one'
            - name: title
              type: VARCHAR(255)
```

## 🔮 Future Enhancements

- [ ] Real-time collaboration
- [ ] Import from a live database connection
- [ ] Export to various diagram formats (PlantUML, Mermaid)
- [ ] Custom field icons
- [ ] Database migration generation
- [ ] API integration

## 📄 License

The original project code is available under the MIT License; see [LICENSE](LICENSE).
Third-party components and sample schemas have separate licenses. The vendored elkjs
bundle in `vendor/elkjs/` is distributed under the Eclipse Public License 2.0 (see
`vendor/elkjs/LICENSE.md`). Sample schemas include AdventureWorks for PostgreSQL (MIT),
MusicBrainz (GPL-2.0-or-later), and OMOP (Apache-2.0); see the sample SQL headers for
sources and license details.

## 🤝 Contributing

Contributions are welcome! Please feel free to submit issues or pull requests.

## 📧 Support

For questions or issues, please open an issue on the repository.

---

**Built with ❤️ using Vanilla JavaScript, SVG, and CSS**
