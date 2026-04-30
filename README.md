# ER Diagram Viewer

A modern, interactive web-based application for visualizing Entity-Relationship (ER) diagrams from YAML data models. Built with vanilla JavaScript, featuring a modular architecture, multiple themes, and powerful export capabilities.

## 🌟 Features

### Core Functionality
- **Dynamic ER Diagram Rendering**: Visualize database schemas from YAML with tables, relationships, and groups
- **Interactive Drag & Drop**: Reposition tables and groups with smooth animations
- **Multiple Themes**: Dark, Light, Forest, Ocean, and Sunset themes with automatic detection
- **Flexible Layouts**: Grid, Circular, and Hierarchical layout algorithms
- **Smart Collision Detection**: Automatic prevention of table overlaps
- **Relationship Visualization**: Multiple line styles (Curved, Orthogonal, Straight) with cardinality labels

### Advanced Features
- **Export Capabilities**:
  - PNG images (high resolution)
  - SVG vector graphics
  - SQL DDL (PostgreSQL, MySQL, SQLite)
  - JSON/YAML data
  - Shareable URLs with embedded data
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
- A local web server (or open directly if CORS is disabled)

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
npx http-server

# Or simply open index.html in your browser
```

3. **Open in browser**:
Navigate to `http://localhost:8000` (or the appropriate port)

### Quick Start

1. Click **"Load YAML"** to paste your schema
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
    name: "Display Name"
    tables: ["table1", "table2"]
    color: "#4a9eff"

tables:
  table_name:
    description: "Table description"
    columns:
      - name: column_name
        type: VARCHAR(255)
        primary_key: true
        description: "Column description"
      - name: foreign_key_column
        type: INTEGER
        foreign_key:
          table: referenced_table
          column: referenced_column
          cardinality: "many-to-one"
```

### Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `+` or `=` | Zoom in |
| `-` | Zoom out |
| `0` | Reset zoom to 100% |
| `F` | Fit diagram to screen |
| `O` | Optimize layout |
| `V` | Toggle detailed/simple view |
| `?` | Show/hide keyboard shortcuts |
| `Esc` | Close modals and dialogs |

### Mouse Controls

- **Drag table**: Click and drag any table to reposition
- **Pan canvas**: Click and drag on empty space
- **Zoom**: Use zoom buttons or Ctrl+Mouse Wheel
- **Toggle view**: Click the icon in the top-right of any table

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
│   ├── diagram-renderer.js # SVG and DOM rendering
│   └── export.js           # Export functionality
└── README.md               # Documentation
```

### Module Overview

#### `config.js`
- Application constants (zoom limits, table sizes, etc.)
- Theme definitions
- Sample data
- Keyboard shortcut mappings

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
- Hierarchical layout (topological sort)
- Collision detection and resolution
- Force-directed optimization

#### `diagram-renderer.js`
- SVG path generation for connections
- Table and group rendering
- Connection point calculation
- Relationship highlighting
- View mode management

#### `export.js`
- PNG export (requires html2canvas)
- SVG export with embedded styles
- SQL DDL generation for multiple dialects
- Shareable URL generation
- JSON/YAML export

#### `app.js`
- Main application initialization
- Event handling
- Module coordination
- User interaction management

## 🎨 Customization

### Adding New Themes

Edit `js/config.js` and add your theme to the `THEMES` object:

```javascript
export const THEMES = {
  mytheme: {
    name: 'My Theme',
    colors: {
      '--bg-primary': '#your-color',
      '--bg-secondary': '#your-color',
      // ... other colors
    }
  }
};
```

Then add the option to the theme selector in `index.html`.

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
    ZOOM_STEP: 0.1
  },
  TABLE: {
    DEFAULT_WIDTH: 280,
    DEFAULT_HEIGHT: 250,
    PADDING: 30
  },
  PERFORMANCE: {
    DEBOUNCE_DELAY: 50,
    CACHE_ENABLED: true
  }
};
```

## 📊 YAML Schema Specification

### Tables
- **Required**: `columns` (array)
- **Optional**: `description` (string)

### Columns
- **Required**: `name`, `type`
- **Optional**: `primary_key`, `foreign_key`, `description`, `unique`, `auto_increment`

### Foreign Keys
- **Required**: `table`, `column`
- **Optional**: `cardinality` (one-to-one, one-to-many, many-to-one, many-to-many)

### Groups
- **Required**: `name`, `tables` (array)
- **Optional**: `color` (hex color)

## 🚀 Advanced Features

### State Persistence

The application automatically saves your work to localStorage:
- Current diagram data
- Table positions
- Zoom and pan state
- User preferences

### Export Options

**PNG Export**:
- High-resolution rendering
- Transparent background option
- Requires html2canvas library

**SVG Export**:
- Vector graphics for perfect scaling
- Embedded styles
- Supports all themes

**SQL Export**:
- PostgreSQL, MySQL, SQLite dialects
- CREATE TABLE statements
- Foreign key constraints
- Indexes for foreign keys

### Shareable URLs

Generate a URL with embedded diagram data that can be shared with others. The data is compressed and encoded in the URL.

## 🎯 Performance Optimization

- **Caching**: Table dimensions are cached to avoid recalculation
- **Debouncing**: Relationship redrawing is debounced for smooth performance
- **Collision Detection**: Optimized O(n²) algorithm with early termination
- **Virtual Rendering**: Can be enabled for very large diagrams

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
    description: "User accounts"
    columns:
      - name: id
        type: INTEGER
        primary_key: true
      - name: email
        type: VARCHAR(255)
        unique: true
        
  posts:
    description: "User posts"
    columns:
      - name: id
        type: INTEGER
        primary_key: true
      - name: user_id
        type: INTEGER
        foreign_key:
          table: users
          column: id
          cardinality: "many-to-one"
      - name: title
        type: VARCHAR(255)
```

## 🔮 Future Enhancements

- [ ] Real-time collaboration
- [ ] Import from existing databases
- [ ] Export to various diagram formats (PlantUML, Mermaid)
- [ ] Table search and filtering
- [ ] Minimap for large diagrams
- [ ] Custom field icons
- [ ] Database migration generation
- [ ] API integration

## 📄 License

This project is open-source and available under the MIT License.

## 🤝 Contributing

Contributions are welcome! Please feel free to submit issues or pull requests.

## 📧 Support

For questions or issues, please open an issue on the repository.

---

**Built with ❤️ using Vanilla JavaScript, SVG, and CSS**