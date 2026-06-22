// Configuration and Constants for ER Diagram Viewer

export const CONFIG = {
    // Canvas settings
    CANVAS: {
        DEFAULT_ZOOM: 1,
        MIN_ZOOM: 0.1,
        MAX_ZOOM: 3,
        ZOOM_STEP: 0.1,
        PAN_SPEED: 1
    },

    // Table dimensions
    TABLE: {
        DEFAULT_WIDTH: 280,
        DEFAULT_HEIGHT: 250,
        MIN_WIDTH: 200,
        MIN_HEIGHT: 150,
        PADDING: 30
    },

    // Performance settings
    PERFORMANCE: {
        DEBOUNCE_DELAY: 50,
        RENDER_DELAY: 100,
        CACHE_ENABLED: true,
        VIRTUAL_RENDERING: false, // Force virtualization on regardless of table count
        VIRTUAL_RENDERING_THRESHOLD: 60, // Auto-enable virtualization above this table count
        VIRTUAL_RENDERING_MARGIN: 400 // World-space px mounted beyond the viewport edge
    },

    // Storage keys
    STORAGE: {
        THEME: 'er-diagram-theme',
        LAYOUT: 'er-diagram-layout',
        SETTINGS: 'er-diagram-settings',
        YAML_DATA: 'er-diagram-yaml',
        POSITIONS: 'er-diagram-positions'
    }
};

// Theme definitions
export const THEMES = {
    dark: {
        name: 'Dark',
        colors: {
            '--bg-primary': '#1a1a1a',
            '--bg-secondary': '#2d2d2d',
            '--bg-table': '#3a3a3a',
            '--bg-group': 'rgba(74, 158, 255, 0.1)',
            '--text-primary': '#ffffff',
            '--text-secondary': '#cccccc',
            '--border-color': '#555555',
            '--accent-color': '#4a9eff',
            '--pk-color': '#ffd700',
            '--fk-color': '#ff6b6b',
            '--connection-color': '#4a9eff',
            '--group-border': '#4a9eff'
        }
    },
    light: {
        name: 'Light',
        colors: {
            '--bg-primary': '#f5f5f5',
            '--bg-secondary': '#ffffff',
            '--bg-table': '#ffffff',
            '--bg-group': 'rgba(33, 150, 243, 0.1)',
            '--text-primary': '#333333',
            '--text-secondary': '#666666',
            '--border-color': '#cccccc',
            '--accent-color': '#2196f3',
            '--pk-color': '#ff9800',
            '--fk-color': '#e91e63',
            '--connection-color': '#2196f3',
            '--group-border': '#2196f3'
        }
    },
    forest: {
        name: 'Forest',
        colors: {
            '--bg-primary': '#1a2f1a',
            '--bg-secondary': '#2d4a2d',
            '--bg-table': '#3a5a3a',
            '--bg-group': 'rgba(76, 175, 80, 0.1)',
            '--text-primary': '#e8f5e8',
            '--text-secondary': '#c8e6c9',
            '--border-color': '#558b55',
            '--accent-color': '#4caf50',
            '--pk-color': '#ffeb3b',
            '--fk-color': '#ff7043',
            '--connection-color': '#66bb6a',
            '--group-border': '#4caf50'
        }
    },
    ocean: {
        name: 'Ocean',
        colors: {
            '--bg-primary': '#0d1f2d',
            '--bg-secondary': '#1a3346',
            '--bg-table': '#26485c',
            '--bg-group': 'rgba(0, 188, 212, 0.1)',
            '--text-primary': '#e0f7fa',
            '--text-secondary': '#b2ebf2',
            '--border-color': '#455a64',
            '--accent-color': '#00bcd4',
            '--pk-color': '#ffc107',
            '--fk-color': '#ff5722',
            '--connection-color': '#26c6da',
            '--group-border': '#00bcd4'
        }
    },
    sunset: {
        name: 'Sunset',
        colors: {
            '--bg-primary': '#2d1b0d',
            '--bg-secondary': '#4a2f1a',
            '--bg-table': '#5c4026',
            '--bg-group': 'rgba(255, 152, 0, 0.1)',
            '--text-primary': '#fff3e0',
            '--text-secondary': '#ffe0b2',
            '--border-color': '#8d6e63',
            '--accent-color': '#ff9800',
            '--pk-color': '#ffeb3b',
            '--fk-color': '#f44336',
            '--connection-color': '#ffab40',
            '--group-border': '#ff9800'
        }
    }
};

// Spacing multipliers
export const SPACING_MULTIPLIERS = {
    compact: 0.8,
    normal: 1.0,
    wide: 1.5
};

// Line styles
export const LINE_STYLES = {
    curved: 'Curved',
    orthogonal: 'Orthogonal (Round)',
    'orthogonal-sharp': 'Orthogonal (Sharp)',
    straight: 'Straight'
};

// Layout types
export const LAYOUTS = {
    grid: 'Grid',
    circular: 'Circular',
    hierarchical: 'Hierarchical'
};

// Keyboard shortcuts
export const SHORTCUTS = {
    ZOOM_IN: ['+', '='],
    ZOOM_OUT: ['-'],
    RESET_ZOOM: ['0'],
    FIT_SCREEN: ['f', 'F'],
    TOGGLE_GROUPS: ['g', 'G'],
    OPTIMIZE: ['o', 'O'],
    TOGGLE_VIEW: ['v', 'V'],
    HELP: ['?'],
    SAVE: ['s', 'S'],
    EXPORT: ['e', 'E'],
    SEARCH: ['/'],
    ESCAPE: ['Escape']
};

// Sample YAML data
export const SAMPLE_DATA = `groups:
  core:
    name: "Core Tables"
    tables: ["factors", "factor_sub_types", "units"]
    color: "#4a9eff"

  user_management:
    name: "User Management"
    tables: ["users", "sessions", "museum_user_bridge"]
    color: "#ff6b6b"

  data_tracking:
    name: "Data & Usage"
    tables: ["usage", "museums"]
    color: "#4caf50"

tables:
  factors:
    description: "Main emission factors table containing calculation values"
    columns:
      - name: reporting_year
        type: INTEGER
        primary_key: false
        description: "Year for which the factor applies"
      - name: factor_unit_code
        type: VARCHAR(10)
        primary_key: true
        description: "Unique identifier for the factor"
      - name: factor_type_code
        type: VARCHAR(10)
        primary_key: false
        foreign_key:
          table: factor_sub_types
          column: factor_type_code
          cardinality: "many-to-one"
        description: "Type classification of the factor"
      - name: factor_sub_type_code
        type: VARCHAR(10)
        primary_key: false
        description: "Sub-type classification"
      - name: input_unit
        type: VARCHAR(20)
        primary_key: false
        foreign_key:
          table: units
          column: input_unit
          cardinality: "many-to-one"
        description: "Unit of measurement for input"
      - name: output_kgco2e
        type: DECIMAL(10,4)
        primary_key: false
        description: "CO2 equivalent output in kg"
      - name: transfer_kgco2e
        type: DECIMAL(10,4)
        primary_key: false
        description: "Transfer CO2 equivalent in kg"
      - name: value
        type: DECIMAL(15,6)
        primary_key: false
        description: "Factor calculation value"
      - name: name
        type: VARCHAR(255)
        primary_key: false
        description: "Human readable name"
      - name: source
        type: TEXT
        primary_key: false
        description: "Data source information"
      - name: source_url
        type: TEXT
        primary_key: false
        description: "URL to source documentation"
      - name: created_date
        type: DATETIME
        primary_key: false
        description: "Record creation timestamp"
      - name: modified_date
        type: DATETIME
        primary_key: false
        description: "Last modification timestamp"
      - name: notes
        type: TEXT
        primary_key: false
        description: "Additional notes and comments"

  factor_sub_types:
    description: "Factor type and subtype definitions"
    columns:
      - name: factor_unit_code
        type: VARCHAR(10)
        primary_key: true
        foreign_key:
          table: factors
          column: factor_unit_code
          cardinality: "one-to-one"
        description: "Reference to main factor"
      - name: factor_type_code
        type: VARCHAR(10)
        primary_key: false
        description: "Type code identifier"
      - name: factor_type_name
        type: VARCHAR(100)
        primary_key: false
        description: "Human readable type name"
      - name: factor_sub_type_code
        type: VARCHAR(10)
        primary_key: false
        description: "Sub-type code identifier"
      - name: factor_sub_type_name
        type: VARCHAR(100)
        primary_key: false
        description: "Human readable sub-type name"
      - name: input_unit
        type: VARCHAR(20)
        primary_key: false
        description: "Associated input unit"
      - name: sub_type_category
        type: VARCHAR(50)
        primary_key: false
        description: "Category classification"
      - name: created_date
        type: DATETIME
        primary_key: false
        description: "Record creation timestamp"
      - name: modified_date
        type: DATETIME
        primary_key: false
        description: "Last modification timestamp"

  usage:
    description: "Usage tracking and reporting data"
    columns:
      - name: usage_id
        type: INTEGER
        primary_key: true
        auto_increment: true
        description: "Unique usage record identifier"
      - name: reporting_year
        type: INTEGER
        primary_key: false
        description: "Reporting year for usage"
      - name: factor_sub_type_code
        type: VARCHAR(10)
        primary_key: false
        description: "Factor sub-type being used"
      - name: input_unit
        type: VARCHAR(20)
        primary_key: false
        foreign_key:
          table: units
          column: input_unit
          cardinality: "many-to-one"
        description: "Input unit reference"
      - name: quantity
        type: DECIMAL(15,4)
        primary_key: false
        description: "Quantity used"
      - name: museum_id
        type: INTEGER
        primary_key: false
        foreign_key:
          table: museums
          column: museum_id
          cardinality: "many-to-one"
        description: "Museum reference"
      - name: created_date
        type: DATETIME
        primary_key: false
        description: "Record creation timestamp"

  units:
    description: "Unit of measurement definitions"
    columns:
      - name: input_unit
        type: VARCHAR(20)
        primary_key: true
        description: "Unit code identifier"
      - name: unit_name
        type: VARCHAR(100)
        primary_key: false
        description: "Human readable unit name"
      - name: unit_category
        type: VARCHAR(50)
        primary_key: false
        description: "Category classification"
      - name: conversion_factor
        type: DECIMAL(15,6)
        primary_key: false
        description: "Conversion factor to base unit"

  users:
    description: "User accounts and authentication"
    columns:
      - name: user_id
        type: INTEGER
        primary_key: true
        auto_increment: true
        description: "Unique user identifier"
      - name: username
        type: VARCHAR(50)
        primary_key: false
        unique: true
        description: "Unique username"
      - name: email
        type: VARCHAR(255)
        primary_key: false
        unique: true
        description: "User email address"
      - name: password_hash
        type: VARCHAR(255)
        primary_key: false
        description: "Hashed password"
      - name: created_date
        type: DATETIME
        primary_key: false
        description: "Account creation date"
      - name: last_login
        type: DATETIME
        primary_key: false
        description: "Last login timestamp"

  sessions:
    description: "User session management"
    columns:
      - name: session_id
        type: VARCHAR(255)
        primary_key: true
        description: "Unique session identifier"
      - name: user_id
        type: INTEGER
        primary_key: false
        foreign_key:
          table: users
          column: user_id
          cardinality: "many-to-one"
        description: "User reference"
      - name: created_date
        type: DATETIME
        primary_key: false
        description: "Session start time"
      - name: expires_date
        type: DATETIME
        primary_key: false
        description: "Session expiration time"

  museums:
    description: "Museum information and details"
    columns:
      - name: museum_id
        type: INTEGER
        primary_key: true
        auto_increment: true
        description: "Unique museum identifier"
      - name: museum_name
        type: VARCHAR(255)
        primary_key: false
        description: "Museum name"
      - name: location
        type: VARCHAR(255)
        primary_key: false
        description: "Museum location"
      - name: created_date
        type: DATETIME
        primary_key: false
        description: "Record creation date"

  museum_user_bridge:
    description: "Many-to-many relationship between museums and users"
    columns:
      - name: bridge_id
        type: INTEGER
        primary_key: true
        auto_increment: true
        description: "Unique bridge identifier"
      - name: museum_id
        type: INTEGER
        primary_key: false
        foreign_key:
          table: museums
          column: museum_id
          cardinality: "many-to-one"
        description: "Museum reference"
      - name: user_id
        type: INTEGER
        primary_key: false
        foreign_key:
          table: users
          column: user_id
          cardinality: "many-to-one"
        description: "User reference"
      - name: role
        type: VARCHAR(50)
        primary_key: false
        description: "User role at museum"
      - name: created_date
        type: DATETIME
        primary_key: false
        description: "Relationship creation date"`;

// Default settings
export const DEFAULT_SETTINGS = {
    theme: 'dark',
    lineStyle: 'curved',
    layout: 'grid',
    spacing: 'normal',
    isDetailedView: true,
    showCardinality: true,
  columnDisplayMode: 'all',
  maxVisibleColumns: 10,
    autoSave: true
};

// Validation schema for YAML
export const YAML_SCHEMA = {
    required: ['tables'],
    tables: {
        type: 'object',
        required: ['columns'],
        columns: {
            type: 'array',
            items: {
                required: ['name', 'type'],
                optional: ['primary_key', 'foreign_key', 'description', 'unique', 'auto_increment']
            }
        }
    },
    groups: {
        type: 'object',
        optional: true,
        properties: {
            required: ['name', 'tables'],
            optional: ['color']
        }
    }
};
