# YAML Format Reference

This document describes the full YAML schema accepted by the ER Diagram Viewer.

---

## Top-level Structure

```yaml
description: '...' # (optional) what the schema is for

settings: # (optional) global diagram defaults
    ...

enums: # (optional) enum types that column types can name
    enum_name: [value1, value2]

groups: # (optional) visual group containers
    group_key: ...

tables: # (required) table definitions
    table_key: ...

views: # (optional) saved views — named subsets of tables
layout: # (optional) where each table is drawn
    view_key: ...
```

All keys under `tables`, `groups` and `enums` are arbitrary identifiers you choose.  
Table names as written under `tables:` are the names displayed in the diagram and used in foreign key references.

---

## `settings` Block

Overrides the viewer's default display settings for this diagram.

| Field                 | Type    | Values                | Default    | Description                                            |
| --------------------- | ------- | --------------------- | ---------- | ------------------------------------------------------ |
| `detail_mode`         | string  | `detailed`, `simple`  | `detailed` | Show or hide column types and descriptions globally    |
| `column_mode`         | string  | `all`, `key-ref-only` | `all`      | Show all columns or only primary/foreign keys globally |
| `max_visible_columns` | integer | any positive integer  | `10`       | Maximum rows visible before scrollbar appears          |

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
        name: 'Display Name' # (required) label shown on the group box
        color: '#3a6a8a' # (optional) hex colour for the group border/fill
        tables: # (required) list of table keys that belong to this group
            - table_name_1
            - table_name_2
```

| Field    | Type   | Description                                                                                                                         |
| -------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `name`   | string | **Required.** Human-readable label rendered above the group box. A group without one fails validation and the diagram does not load |
| `color`  | string | CSS hex colour (e.g. `#4a7c59`). Semi-transparent fill is derived automatically                                                     |
| `tables` | list   | **Required.** Table keys (matching keys under `tables:`) that are drawn inside this group                                           |

A table can only be drawn in one group. If a table is listed in more than one, the first group owns it and validation shows a warning.

---

## `views` Block

Saved views are named subsets of tables, optionally with their positions, so a view of a large
schema travels with the YAML. Pick one in the **views** dropdown in the toolbar to show only its
tables; pick **All tables** (or **Back to full diagram**) to return to the whole diagram.

```yaml
views:
    billing:
        name: 'Billing' # (optional) label shown in the dropdown; defaults to the key
        tables: # (required) tables the view shows
            - customers
            - invoices
        positions: # (optional) where each table is drawn in this view
            customers: { x: 0, y: 0 }
            invoices: { x: 320, y: 0 }
```

| Field       | Type    | Description                                                                                      |
| ----------- | ------- | ------------------------------------------------------------------------------------------------ |
| `name`      | string  | Label shown in the views dropdown                                                                |
| `tables`    | list    | **Required.** Non-empty list of table keys. Unknown tables give a warning and are skipped        |
| `positions` | mapping | Table key → `{ x, y }` (numbers). Used when every table in the view has one, else it is laid out |

**Save view** stores the tables currently shown in focus mode (a focused group or table, or the
open view) — or, outside focus mode, the tables matching the search — with their current positions,
under a name you are asked for. The view's key is the name in lower case with other characters
replaced by `_`; saving under an existing name replaces that view. **Delete view** removes the open
view. Both rewrite only the `views:` block of the YAML, so comments elsewhere are kept.

Mermaid, DBML and PlantUML exports drop `views` (the export warns).

---

## `layout` Block

Where each table is drawn, so an arrangement travels with the YAML file or share link.

```yaml
layout:
    positions:
        customers: { x: 0, y: 0 }
        invoices: { x: 320, y: 0 }
```

| Field       | Type    | Description                                                                                                     |
| ----------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `positions` | mapping | Table key → `{ x, y }` (numbers). Tables it leaves out are placed around the others; unknown tables are ignored |

The app takes the block out of the text when it loads a file and keeps the positions itself, so the
editor doesn't show it. Saving, downloading, copying the YAML and **Copy Link** write it back with
the current positions. Turn off **Include table positions when saving and sharing** in Settings to
leave it out. Without the block (or with no known table in it) the diagram is laid out automatically.

---

## `enums` Block

Enum types: each key is an enum name and its value the list of allowed values, in order. A column
whose `type` is exactly an enum's name (case matters) is a column of that enum.

```yaml
enums:
    order_status: [pending, paid, shipped]
    priority: ['1', '2', '3'] # quote values that would otherwise read as numbers or booleans

tables:
    orders:
        columns:
            - name: status
              type: order_status
              default: pending
```

In detailed view an enum column's type is underlined; hover it for the values.

| Format              | Import                                                                                                                                                            | Export                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| PostgreSQL SQL      | `CREATE TYPE name AS ENUM (...)`; a column type naming it (quoted, schema-qualified or in another case) becomes the enum's name. Other `CREATE TYPE`s are ignored | `CREATE TYPE "name" AS ENUM (...)` before the tables; columns use `"name"` |
| MySQL SQL           | An inline `ENUM('a', 'b')` column type becomes an enum named `<table>_<column>` (`_2`, ... if that name is taken by different values)                             | Inline `ENUM('a', 'b')` column type                                        |
| SQLite / SQL Server | —                                                                                                                                                                 | `TEXT` / `NVARCHAR(n)` (n = longest value) and `CHECK (column IN (...))`   |
| DBML                | `enum [schema.]name { value [note: '...'] }` (value notes are dropped); a `schema.name` column type becomes `name`                                                | `enum name { value }` blocks                                               |

Schema diff lists added, removed and changed enums. Its migration SQL creates new types and adds
new values with `ALTER TYPE ... ADD VALUE [BEFORE ...]` on PostgreSQL (and drops removed types
after the tables); removing or reordering values needs the type recreated, so that is left as a
review comment. MySQL restates each column of a changed enum with `MODIFY COLUMN`; SQLite and SQL
Server get a review comment naming the columns whose `CHECK` constraint needs updating. Mermaid
and PlantUML keep the enum's name as the column type.

## `description`

An optional top-level string describing the schema. DBML import fills it from the `Project`
note and any sticky `Note` blocks (joined by blank lines); DBML export writes it as the note of a
`Project schema { ... }` block.

---

## `tables` Block

Each entry under `tables` defines one database table.

```yaml
tables:
    users:
        description: 'Registered application users'
        view: # (optional) per-table display overrides
            detail_mode: auto
            column_mode: all
            max_visible_columns: 5
        columns:
            - name: id
              type: INT
              primary_key: true
              auto_increment: true
              description: 'Surrogate primary key'

            - name: email
              type: VARCHAR(255)
              unique: true
              description: 'Login email address'

            - name: role_id
              type: INT
              foreign_key:
                  table: roles
                  column: id
                  cardinality: many-to-one
```

### Table-level Fields

| Field          | Type   | Description                                                                                           |
| -------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| `description`  | string | Short description shown below the table name in the header; SQL export emits it as a database comment |
| `view`         | object | Per-table display overrides (see below)                                                               |
| `columns`      | list   | Ordered list of column definitions                                                                    |
| `foreign_keys` | list   | Composite (multi-column) foreign keys (see [Composite Keys](#composite-keys))                         |
| `indexes`      | list   | Indexes, unique or not, over one or more columns (see [Indexes](#indexes))                            |

---

## `view` (Per-table Overrides)

The `view` block inside a table overrides the global `settings` for that individual table.  
Overrides are also written back to the YAML text when changed interactively via the table header icons; the edit is made in place, so comments and formatting are kept.

| Field                 | Type    | Values                       | Description                                                                                                       |
| --------------------- | ------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `detail_mode`         | string  | `auto`, `detailed`, `simple` | `auto` (the default) inherits the global setting; `detailed` forces full column rows; `simple` shows compact rows |
| `column_mode`         | string  | `all`, `key-ref-only`        | Omit to inherit the global setting; `all` shows every column; `key-ref-only` shows only PK and FK columns         |
| `max_visible_columns` | integer | any positive integer         | Per-table row limit before scrollbar                                                                              |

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

| Field            | Type    | Description                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`           | string  | Column name **(required)**                                                                                                                                                                                                                                                                                                                                                                                |
| `type`           | string  | SQL type string e.g. `INT`, `VARCHAR(255)`, `TIMESTAMP` **(required)**                                                                                                                                                                                                                                                                                                                                    |
| `primary_key`    | boolean | Marks the column as a primary key (`true`/`false`). Several `primary_key` columns in one table form a single composite primary key (see [Composite Keys](#composite-keys))                                                                                                                                                                                                                                |
| `auto_increment` | boolean | Column value is auto-incremented by the database                                                                                                                                                                                                                                                                                                                                                          |
| `unique`         | boolean | Column has a unique constraint                                                                                                                                                                                                                                                                                                                                                                            |
| `not_null`       | boolean | Column is `NOT NULL`. Written by SQL import (omitted for primary keys). Shown as an `NN` badge in detailed view (not on primary keys, which are implicitly `NOT NULL`); emitted as `NOT NULL` by SQL export; read from and written to DBML as `not null`. Columns without it are not marked                                                                                                               |
| `default`        | string  | Column default value. Written by SQL import (surrounding quotes removed). Shown as `= value` beside the type in detailed view; emitted as `DEFAULT ...` by SQL export, where numbers, booleans, `NULL`, `CURRENT_TIMESTAMP`, function calls such as `now()` and parenthesised expressions are written as-is and any other text is quoted as a string literal; read from and written to DBML as `default:` |
| `description`    | string  | Short description rendered in detailed view; SQL export emits it as a database comment                                                                                                                                                                                                                                                                                                                    |
| `foreign_key`    | object  | Foreign key relationship (see below)                                                                                                                                                                                                                                                                                                                                                                      |

### `foreign_key` Object

```yaml
foreign_key:
    table: other_table # key of the referenced table (required)
    column: id # column name in the referenced table (required)
    cardinality: many-to-one # relationship type (optional)
    on_delete: CASCADE # referential action (optional)
    on_update: NO ACTION # referential action (optional)
```

| Field         | Type   | Values                                                     | Description                                                                                                      |
| ------------- | ------ | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `table`       | string | —                                                          | Key of the target table under `tables:`                                                                          |
| `column`      | string | —                                                          | Column name in the target table that this key references                                                         |
| `cardinality` | string | `one-to-one`, `one-to-many`, `many-to-one`, `many-to-many` | Determines the arrowhead style on the connector. Any other value produces a validation warning                   |
| `on_delete`   | string | e.g. `CASCADE`, `SET NULL`, `RESTRICT`, `NO ACTION`        | `ON DELETE` action. Written by SQL import and emitted as `ON DELETE ...` by SQL export; not drawn on the diagram |
| `on_update`   | string | e.g. `CASCADE`, `SET NULL`, `RESTRICT`, `NO ACTION`        | `ON UPDATE` action. Same behaviour as `on_delete`                                                                |

A foreign key may point at its own table (self-reference, e.g. `parent_id` -> `id`); it is drawn as a loop on the table's right edge.

### Composite Keys

**Composite primary key** — mark every column of the key with `primary_key: true`. The columns
together form one primary key: SQL export emits a single `PRIMARY KEY (a, b)` constraint and DBML
export an `indexes { (a, b) [pk] }` block.

**Composite foreign key** — a foreign key over several columns goes in the table-level
`foreign_keys` list rather than on a column, so it is one relationship:

```yaml
tables:
    order_lines:
        columns:
            - name: order_id
              type: INT
              primary_key: true
            - name: line_no
              type: INT
              primary_key: true

    shipments:
        columns:
            - name: id
              type: INT
              primary_key: true
            - name: order_id
              type: INT
            - name: line_no
              type: INT
        foreign_keys:
            - columns: [order_id, line_no] # columns in this table (required)
              references: # (required)
                  table: order_lines # key of the referenced table
                  columns: [order_id, line_no] # referenced columns, in the same order
              cardinality: many-to-one # (optional) same values as foreign_key
              on_delete: CASCADE # (optional)
              on_update: NO ACTION # (optional)
```

| Field                | Type   | Description                                                                                                 |
| -------------------- | ------ | ----------------------------------------------------------------------------------------------------------- |
| `columns`            | list   | Column names in this table, in key order                                                                    |
| `references.table`   | string | Key of the target table under `tables:`                                                                     |
| `references.columns` | list   | Columns in the target table; the nth column here pairs with the nth entry of `columns`, so the counts match |
| `cardinality`        | string | As for `foreign_key`                                                                                        |
| `on_delete`          | string | As for `foreign_key`                                                                                        |
| `on_update`          | string | As for `foreign_key`                                                                                        |

The diagram draws one connector per composite foreign key, anchored at its first column pair,
and shows the FK icon on each of its columns. SQL export emits one
`FOREIGN KEY (a, b) REFERENCES t (x, y)` constraint (and one index over the columns); SQL import
reads a multi-column `FOREIGN KEY` constraint into this list; DBML reads and writes it as
`Ref: shipments.(order_id, line_no) > order_lines.(order_id, line_no)`. Mermaid and PlantUML have
no composite keys, so their export writes one relationship labelled with all the columns.

### Indexes

A table's indexes go in its table-level `indexes` list. Use it for non-unique indexes and for
unique constraints over several columns; a single-column unique constraint can stay as
`unique: true` on the column.

```yaml
tables:
    person:
        columns:
            - name: id
              type: INT
              primary_key: true
            - name: first_name
              type: VARCHAR(50)
            - name: last_name
              type: VARCHAR(50)
            - name: email
              type: VARCHAR(255)
        indexes:
            - { columns: [last_name, first_name], name: ix_person_name }
            - columns: [email, last_name] # columns in this table, in index order (required)
              unique: true # (optional) unique index; default false
              name: uq_person_email # (optional) index name
```

| Field     | Type    | Description                                                                         |
| --------- | ------- | ----------------------------------------------------------------------------------- |
| `columns` | list    | Column names in this table, in index order **(required)**                           |
| `unique`  | boolean | The combination of the columns is unique                                            |
| `name`    | string  | Index name; SQL export generates `idx_<table>_<columns>` (`uq_` if unique) if unset |

Indexed columns show an `IX` badge in detailed view (hover it for the indexes). SQL export emits
each entry as `CREATE [UNIQUE] INDEX` (and skips its own foreign key index when an entry already
starts with the foreign key's columns); SQL import reads `CREATE [UNIQUE] INDEX` (named or not),
MySQL `KEY` / `INDEX` lines, `ALTER TABLE ... ADD INDEX` and multi-column `UNIQUE` constraints into
this list (a MySQL prefix length such as `name(10)` is dropped; expression and partial `WHERE`
indexes are skipped with an error, MySQL `FULLTEXT` / `SPATIAL` indexes silently); DBML reads and
writes it as an
`indexes { (a, b) [unique, name: 'ix'] }` block. The data dictionary lists each table's indexes,
and schema diff reports added and removed indexes. Mermaid and PlantUML export leave them out.

### Editing tables and columns on the diagram

Tables and columns can be edited on the diagram and the changes are written back to the YAML:

- **Double-click empty canvas** to add a table there. The table editor opens with an `id INTEGER`
  primary key column to start from.
- Hovering a table shows **✎** (edit) and **¶** (edit, starting at the description) above its
  header, and **×** (delete). Deleting a table also removes it from groups and saved views (a view
  left with no tables is removed); it is refused while another table has a foreign key to it —
  delete or change those foreign keys first.
- **+** in a table header, or **✎** on a column, opens the same editor at a new column or at that
  one. **×** on a column deletes it (refused while an index or a composite foreign key uses it).
- The **table editor** changes the table's name and description, and each column's name, type,
  flags, default, description and foreign key, with buttons to add, remove and reorder columns.
  Saving is one edit and one undo step. Renaming a table or column also renames it in every foreign
  key, index, group and view that refers to it. Composite foreign keys and indexes are edited in the
  YAML.
- **⇢** on a column: drag it onto another column to make it a foreign key to that one, then choose
  the cardinality.
- Hovering a group box shows **✎** (rename — only the group's `name` changes; its key is kept, so
  a collapsed group stays collapsed), a colour swatch (pick a new `color`) and **×** (delete the
  group; its tables stay on the diagram, ungrouped; deleting the last group removes `groups:`) in
  its title.
- **▣** above a table header moves the table to a group: choose an existing group, a new one — its
  key is the name in lower case with other characters replaced by `_`, and it gets a colour no other
  group uses — or no group, to take
  the table out of its group. The table is placed below the tables of the group it joins, or below
  the box of the group it leaves. While searching, **Group** beside the search box does the same
  for every matching table, in one step. A group left with no tables stays in the YAML as
  `tables: []` but is not drawn until a table is moved back into it.

An edit that would make the schema invalid (e.g. deleting a column another foreign key references)
is refused. Each edit is made in place in the YAML text, so comments and formatting are kept, and
is one undo step.

---

## Validation

Errors stop the diagram loading; warnings are shown but the diagram still renders.

**Errors**

- `tables` is missing, is not a mapping (a list is rejected) or is empty
- A table is not a mapping, or has a missing/empty `columns` list
- A column is not a mapping, or is missing `name` or `type`; duplicate column names within a table
- A `foreign_key` is not a mapping, is missing `table` or `column`, or references a table or column that does not exist
- `foreign_keys` is not a list, or an entry is not a mapping, has a missing/empty `columns` list or `references` mapping, lists a column the table does not have, references a table or column that does not exist, or has a different number of `columns` and `references.columns`
- `indexes` is not a list, or an entry is not a mapping, has a missing/empty `columns` list, lists a column the table does not have, has a `unique` that is not `true`/`false`, or has a `name` that is not a non-empty string
- `enums` is not a mapping, or an enum is not a non-empty list of strings
- `description` is not a string
- `groups` is not a mapping, or a group is not a mapping, is missing `name`, or has a missing/invalid `tables` list
- A group lists a table that does not exist
- `views` is not a mapping, or a view is not a mapping, has a non-string `name`, has a missing/empty `tables` list, or has `positions` that are not a mapping of `{ x, y }` numbers
- `layout` is not a mapping, or its `positions` are not a mapping of `{ x, y }` numbers

**Warnings**

- A table has no primary key column (several `primary_key` columns are one composite key, not a warning)
- Invalid `cardinality` value
- A table is listed in more than one group (the first group owns it)
- A view lists a table that does not exist
- An index `name` is used more than once (PostgreSQL and SQLite need index names to be unique across the schema, so SQL export for them would fail)
- A column type looks like an enum that `enums` does not define: it matches an enum name only in a different case, or it is a bare name containing an underscore (such as `order_status`) other than a known built-in type (`sql_variant`, `pg_lsn`, `timestamp_tz`, ...)

---

## Complete Example

```yaml
settings:
    detail_mode: detailed
    column_mode: all
    max_visible_columns: 10

groups:
    auth:
        name: 'Authentication'
        color: '#2d6a4f'
        tables:
            - users
            - roles

    orders_group:
        name: 'Orders'
        color: '#3a6a8a'
        tables:
            - orders
            - order_items

tables:
    users:
        description: 'Registered users'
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
        description: 'User roles and permissions'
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
        description: 'Customer orders'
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
        description: 'Line items within an order'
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
              description: 'Reference to product catalogue'
            - name: quantity
              type: INT
            - name: unit_price
              type: DECIMAL(10,2)
```

---

## Interactive Header Icons

Each table has three icon buttons in its header:

| Icon             | Name        | Action                                                                                                                                                                                                     |
| ---------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `◧`              | Toggle view | Switch between **detailed** (type + description) and **simple** (name only) row display for this table                                                                                                     |
| `⊚` / `◉` / `🔑` | Column mode | Cycle through inherit (global setting, `⊚`) → `all` (`◉`) → `key-ref-only` (`🔑`) → inherit. Returning to inherit removes `column_mode` from the `view:` block                                             |
| `#` / _number_   | Row limit   | Click and enter a number (via a prompt) to set a per-table max visible rows; leave it blank to return to the global default. Shows `#` when using the global default or the current number when overridden |

Changes made via these buttons are saved back to the YAML `view:` block automatically, in place (an empty `view:` block is removed). If the text cannot be patched in place, the YAML is re-written from the parsed data and comments/formatting are lost (a warning toast says so).
