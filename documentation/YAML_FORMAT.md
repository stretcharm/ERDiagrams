# YAML Format Reference

This document describes the full YAML schema accepted by the ER Diagram Viewer.

---

## Top-level Structure

```yaml
settings:          # (optional) global diagram defaults
  ...

groups:            # (optional) visual group containers
  group_key:
    ...

tables:            # (required) table definitions
  table_key:
    ...
```

All keys under `tables` and `groups` are arbitrary identifiers you choose.  
Table names as written under `tables:` are the names displayed in the diagram and used in foreign key references.

---

## `settings` Block

Overrides the viewer's default display settings for this diagram.

| Field                  | Type    | Values                        | Default      | Description |
|------------------------|---------|-------------------------------|--------------|-------------|
| `detail_mode`          | string  | `detailed`, `simple`          | `detailed`   | Show or hide column types and descriptions globally |
| `column_mode`          | string  | `all`, `key-ref-only`         | `all`        | Show all columns or only primary/foreign keys globally |
| `max_visible_columns`  | integer | any positive integer          | `10`         | Maximum rows visible before scrollbar appears |

**Example:**
```yaml
settings:
  detail_mode: detailed
  column_mode: all
  max_visible_columns: 8
```

---

## `groups` Block

Groups are transparent coloured boxes that visually cluster related tables.  
They resize automatically to fit their contained tables when tables are dragged.

```yaml
groups:
  group_key:
    name: "Display Name"     # (optional) label shown on the group box
    color: "#3a6a8a"         # (optional) hex colour for the group border/fill
    tables:                  # list of table keys that belong to this group
      - table_name_1
      - table_name_2
```

| Field    | Type   | Description |
|----------|--------|-------------|
| `name`   | string | Human-readable label rendered above the group box |
| `color`  | string | CSS hex colour (e.g. `#4a7c59`). Semi-transparent fill is derived automatically |
| `tables` | list   | Table keys (matching keys under `tables:`) that are drawn inside this group |

---

## `tables` Block

Each entry under `tables` defines one database table.

```yaml
tables:
  users:
    description: "Registered application users"
    view:                        # (optional) per-table display overrides
      detail_mode: auto
      column_mode: all
      max_visible_columns: 5
    columns:
      - name: id
        type: INT
        primary_key: true
        auto_increment: true
        description: "Surrogate primary key"

      - name: email
        type: VARCHAR(255)
        unique: true
        description: "Login email address"

      - name: role_id
        type: INT
        foreign_key:
          table: roles
          column: id
          cardinality: many-to-one
```

### Table-level Fields

| Field         | Type   | Description |
|---------------|--------|-------------|
| `description` | string | Short description shown below the table name in the header |
| `view`        | object | Per-table display overrides (see below) |
| `columns`     | list   | Ordered list of column definitions |

---

## `view` (Per-table Overrides)

The `view` block inside a table overrides the global `settings` for that individual table.  
Overrides are also persisted back to the YAML when changed interactively via the table header icons.

| Field                  | Type    | Values                                    | Description |
|------------------------|---------|-------------------------------------------|-------------|
| `detail_mode`          | string  | `auto`, `detailed`, `simple`              | `auto` inherits the global setting; `detailed` forces full column rows; `simple` shows compact rows |
| `column_mode`          | string  | `auto`, `all`, `key-ref-only`             | `auto` inherits global; `all` shows every column; `key-ref-only` shows only PK and FK columns |
| `max_visible_columns`  | integer | any positive integer                      | Per-table row limit before scrollbar |

**Example — show only key columns, max 4 rows:**
```yaml
  orders:
    view:
      column_mode: key-ref-only
      max_visible_columns: 4
```

---

## Column Definitions

Each item in the `columns` list may contain:

| Field             | Type    | Description |
|-------------------|---------|-------------|
| `name`            | string  | Column name **(required)** |
| `type`            | string  | SQL type string e.g. `INT`, `VARCHAR(255)`, `TIMESTAMP` **(required)** |
| `primary_key`     | boolean | Marks the column as a primary key (`true`/`false`) |
| `auto_increment`  | boolean | Column value is auto-incremented by the database |
| `unique`          | boolean | Column has a unique constraint |
| `description`     | string  | Short description rendered in detailed view |
| `foreign_key`     | object  | Foreign key relationship (see below) |

### `foreign_key` Object

```yaml
foreign_key:
  table: other_table     # key of the referenced table (required)
  column: id             # column name in the referenced table (required)
  cardinality: many-to-one  # relationship type (optional)
```

| Field         | Type   | Values | Description |
|---------------|--------|--------|-------------|
| `table`       | string | —      | Key of the target table under `tables:` |
| `column`      | string | —      | Column name in the target table that this key references |
| `cardinality` | string | `one-to-one`, `one-to-many`, `many-to-one`, `many-to-many` | Determines the arrowhead style on the connector |

---

## Complete Example

```yaml
settings:
  detail_mode: detailed
  column_mode: all
  max_visible_columns: 10

groups:
  auth:
    name: "Authentication"
    color: "#2d6a4f"
    tables:
      - users
      - roles

  orders_group:
    name: "Orders"
    color: "#3a6a8a"
    tables:
      - orders
      - order_items

tables:
  users:
    description: "Registered users"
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
          cardinality: many-to-one

  roles:
    description: "User roles and permissions"
    view:
      column_mode: all
    columns:
      - name: id
        type: INT
        primary_key: true
        auto_increment: true
      - name: name
        type: VARCHAR(50)
        unique: true

  orders:
    description: "Customer orders"
    columns:
      - name: id
        type: INT
        primary_key: true
        auto_increment: true
      - name: user_id
        type: INT
        foreign_key:
          table: users
          column: id
          cardinality: many-to-one
      - name: created_at
        type: TIMESTAMP

  order_items:
    description: "Line items within an order"
    view:
      max_visible_columns: 5
    columns:
      - name: id
        type: INT
        primary_key: true
        auto_increment: true
      - name: order_id
        type: INT
        foreign_key:
          table: orders
          column: id
          cardinality: many-to-one
      - name: product_id
        type: INT
        description: "Reference to product catalogue"
      - name: quantity
        type: INT
      - name: unit_price
        type: DECIMAL(10,2)
```

---

## Interactive Header Icons

Each table has three icon buttons in its header:

| Icon | Name | Action |
|------|------|--------|
| `◧`  | Toggle view | Switch between **detailed** (type + description) and **simple** (name only) row display for this table |
| `⊚` / `◉` / `🔑` | Column mode | Cycle through `auto` → `all` → `key/ref only` column visibility. Icon changes to reflect override status |
| `#` / *number* | Row limit | Click to set a per-table max visible rows. Shows `#` when using the global default or the current number when overridden |

Changes made via these buttons are saved back to the YAML `view:` block automatically.
