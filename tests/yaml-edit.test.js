// Tests for in-place table / column / foreign key edits of the YAML text

import fs from 'fs';
import path from 'path';
import {
    addColumnYaml,
    addGroupData,
    addGroupYaml,
    addTableYaml,
    deleteColumnYaml,
    deleteGroupData,
    deleteGroupYaml,
    deleteTableData,
    deleteTableYaml,
    moveTableToGroupData,
    moveTableToGroupYaml,
    renameColumnData,
    renameColumnYaml,
    renameTableData,
    renameTableYaml,
    setForeignKeyYaml,
    setGroupColorData,
    setGroupColorYaml,
    setGroupNameData,
    setGroupNameYaml,
    setTableDescriptionYaml,
    yamlScalar,
} from '../js/yaml-edit.js';
import { validateYAML } from '../js/utils.js';

const jsyaml = require('js-yaml');

const YAML = `# Shop schema
tables:
    # Customers
    users:
        description: 'Registered users'
        columns:
            - name: id # surrogate key
              type: INT
              primary_key: true
            - name: email
              type: VARCHAR(255)
    orders:
        columns:
            - name: id
              type: INT
              primary_key: true
            - name: user_id
              type: INT
              foreign_key:
                  table: users
                  column: id # owner
                  on_delete: CASCADE
            # trailing comment
    tags:
        columns:
        - name: id
          type: INT
`;

const load = text => jsyaml.load(text);

describe('yamlScalar', () => {
    test('leaves plain names and types unquoted', () => {
        expect(yamlScalar('user_id')).toBe('user_id');
        expect(yamlScalar('DECIMAL(10, 2)')).toBe('DECIMAL(10, 2)');
        expect(yamlScalar('many-to-one')).toBe('many-to-one');
    });

    test('quotes values YAML would misread', () => {
        expect(yamlScalar('true')).toBe("'true'");
        expect(yamlScalar('2fa')).toBe("'2fa'");
        expect(yamlScalar("it's: x")).toBe("'it''s: x'");
        expect(load(`v: ${yamlScalar("a # b's")}`).v).toBe("a # b's");
    });
});

describe('addColumnYaml', () => {
    test('appends the column after the last one, matching its indentation', () => {
        const out = addColumnYaml(YAML, 'users', { name: 'created_at', type: 'TIMESTAMP' });
        expect(out).toContain(
            '              type: VARCHAR(255)\n            - name: created_at\n              type: TIMESTAMP\n    orders:'
        );
        expect(load(out).tables.users.columns.map(c => c.name)).toEqual([
            'id',
            'email',
            'created_at',
        ]);
        expect(out).toContain('# surrogate key');
        expect(out).toContain('# Customers');
    });

    test('appends before trailing comments and nested blocks end', () => {
        const out = addColumnYaml(YAML, 'orders', { name: 'total', type: 'DECIMAL(10, 2)' });
        const cols = load(out).tables.orders.columns;
        expect(cols[2]).toEqual({ name: 'total', type: 'DECIMAL(10, 2)' });
        expect(cols[1].foreign_key.on_delete).toBe('CASCADE');
        expect(out.indexOf('name: total')).toBeLessThan(out.indexOf('# trailing comment'));
    });

    test('handles list items at the same indent as `columns:`', () => {
        const out = addColumnYaml(YAML, 'tags', { name: 'label', type: 'TEXT' });
        expect(out).toContain('        - name: label\n          type: TEXT');
        expect(load(out).tables.tags.columns).toHaveLength(2);
    });

    test('keeps CRLF line endings', () => {
        const out = addColumnYaml(YAML.replace(/\n/g, '\r\n'), 'users', {
            name: 'x',
            type: 'INT',
        });
        expect(out.split('\r\n').length).toBe(YAML.split('\n').length + 2);
        expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    });

    test('returns null for an unknown table or flow-style columns', () => {
        expect(addColumnYaml(YAML, 'nope', { name: 'x', type: 'INT' })).toBeNull();
        const flow = 'tables:\n  t:\n    columns: [{ name: id, type: INT }]\n';
        expect(addColumnYaml(flow, 't', { name: 'x', type: 'INT' })).toBeNull();
    });
});

describe('deleteColumnYaml', () => {
    test('removes the whole list item, nested blocks included', () => {
        const out = deleteColumnYaml(YAML, 'orders', 'user_id');
        expect(load(out).tables.orders.columns.map(c => c.name)).toEqual(['id']);
        expect(out).not.toContain('on_delete');
        expect(out).toContain('# trailing comment');
        expect(out).toContain('# Shop schema');
    });

    test('removes the first column', () => {
        const out = deleteColumnYaml(YAML, 'users', 'id');
        expect(load(out).tables.users.columns).toEqual([{ name: 'email', type: 'VARCHAR(255)' }]);
    });

    test('returns null for an unknown column', () => {
        expect(deleteColumnYaml(YAML, 'users', 'nope')).toBeNull();
    });
});

describe('renameColumnYaml', () => {
    test('renames the column and keeps its comment', () => {
        const out = renameColumnYaml(YAML, 'users', 'email', 'email_address');
        expect(load(out).tables.users.columns[1].name).toBe('email_address');
        expect(out.split('\n').length).toBe(YAML.split('\n').length);
    });

    test('updates foreign keys that reference the column', () => {
        const out = renameColumnYaml(YAML, 'users', 'id', 'user_id');
        const data = load(out);
        expect(data.tables.users.columns[0].name).toBe('user_id');
        expect(data.tables.orders.columns[1].foreign_key.column).toBe('user_id');
        // Same-named column in another table is untouched
        expect(data.tables.orders.columns[0].name).toBe('id');
        expect(out).toContain('            - name: user_id # surrogate key');
        expect(out).toContain('column: user_id # owner');
    });

    test('quotes names that need it', () => {
        const out = renameColumnYaml(YAML, 'users', 'email', 'null');
        expect(load(out).tables.users.columns[1].name).toBe('null');
    });

    test('matches quoted names', () => {
        const text = "tables:\n  t:\n    columns:\n      - name: 'my col'\n        type: INT\n";
        expect(load(renameColumnYaml(text, 't', 'my col', 'b')).tables.t.columns[0].name).toBe('b');
    });

    test('returns null when a flow-style foreign key may reference the column', () => {
        const text =
            'tables:\n  a:\n    columns:\n      - name: id\n        type: INT\n' +
            '  b:\n    columns:\n      - name: a_id\n        type: INT\n' +
            '        foreign_key: { table: a, column: id }\n';
        expect(renameColumnYaml(text, 'a', 'id', 'pk')).toBeNull();
    });
});

describe('setForeignKeyYaml', () => {
    test('adds a foreign_key block to a column without one', () => {
        const out = setForeignKeyYaml(YAML, 'users', 'email', {
            table: 'orders',
            column: 'id',
            cardinality: 'one-to-one',
        });
        expect(out).toContain(
            '              type: VARCHAR(255)\n              foreign_key:\n                  table: orders\n                  column: id\n                  cardinality: one-to-one\n    orders:'
        );
        expect(load(out).tables.users.columns[1].foreign_key).toEqual({
            table: 'orders',
            column: 'id',
            cardinality: 'one-to-one',
        });
    });

    test('updates an existing block in place, keeping other keys and comments', () => {
        const out = setForeignKeyYaml(YAML, 'orders', 'user_id', {
            table: 'users',
            column: 'email',
            cardinality: 'many-to-one',
        });
        expect(load(out).tables.orders.columns[1].foreign_key).toEqual({
            table: 'users',
            column: 'email',
            on_delete: 'CASCADE',
            cardinality: 'many-to-one',
        });
        expect(out).toContain('column: email # owner');
        expect(out).toContain('# trailing comment');
    });

    test('returns null for a flow-style foreign key', () => {
        const text =
            'tables:\n  b:\n    columns:\n      - name: a_id\n        type: INT\n' +
            '        foreign_key: { table: a, column: id }\n';
        expect(
            setForeignKeyYaml(text, 'b', 'a_id', {
                table: 'a',
                column: 'x',
                cardinality: 'one-to-one',
            })
        ).toBeNull();
    });
});

describe('sample schema round-trips', () => {
    const sample = fs.readFileSync(path.join(process.cwd(), 'sample_er.yml'), 'utf8');
    const data = load(sample);
    const [tableName, table] = Object.entries(data.tables)[0];

    test('every edit changes only the targeted data', () => {
        const added = load(addColumnYaml(sample, tableName, { name: 'zz_new', type: 'INT' }));
        const expected = load(sample);
        expected.tables[tableName].columns.push({ name: 'zz_new', type: 'INT' });
        expect(added).toEqual(expected);

        const last = table.columns[table.columns.length - 1].name;
        const removed = load(deleteColumnYaml(sample, tableName, last));
        const expectedRemoved = load(sample);
        expectedRemoved.tables[tableName].columns.pop();
        expect(removed).toEqual(expectedRemoved);
    });
});

const SCHEMA = `# Shop
groups:
    sales: # sales tables
        name: Sales
        tables: [users, "orders"]
    misc:
        name: Misc
        tables:
            - tags # tag list
            - users
views:
    main:
        name: Main
        tables:
            - users
            - orders
        positions:
            users: { x: 0, y: 0 } # top left
            orders: { x: 320, y: 0 }
    just_tags:
        tables: [tags]
        positions:
            tags:
                x: 5
                y: 6
tables:
    # Customers
    users:
        description: 'Registered users' # shown in header
        columns:
            - name: id
              type: INT
              primary_key: true
            - name: manager_id
              type: INT
              foreign_key:
                  table: users
                  column: id

    orders:
        columns:
            - name: id
              type: INT
              primary_key: true
            - name: user_id
              type: INT
              foreign_key:
                  table: users # owner
                  column: id

    tags:
        columns:
        - name: id
          type: INT
`;

const ID = { name: 'id', type: 'INTEGER', primary_key: true };

// Patch the text and make the same edit to the parsed data; both must agree
function expectSameEdit(text, patched, editData) {
    const expected = load(text);
    editData(expected);
    expect(patched).not.toBeNull();
    expect(load(patched)).toEqual(expected);
    // Same key order too, as the app compares JSON
    expect(JSON.stringify(load(patched))).toBe(JSON.stringify(expected));
}

describe('addTableYaml', () => {
    test('appends the table at the end of `tables:`, indented like the last table', () => {
        const out = addTableYaml(SCHEMA, 'payments', ID);
        expect(
            out.endsWith(
                '    payments:\n        columns:\n        - name: id\n          type: INTEGER\n          primary_key: true\n'
            )
        ).toBe(true);
        expectSameEdit(SCHEMA, out, data => {
            data.tables.payments = { columns: [ID] };
        });
        expect(out).toContain('# Customers');
        expect(out).toContain('- tags # tag list');
    });

    test('uses the column indentation of a nested list and stops before the next key', () => {
        const text = `tables:\n  a:\n    columns:\n      - name: id\n        type: INT\n\n# Views\nviews:\n  v:\n    tables: [a]\n`;
        const out = addTableYaml(text, 'b', ID);
        expect(out).toContain(
            '        type: INT\n  b:\n    columns:\n      - name: id\n        type: INTEGER\n        primary_key: true\n\n# Views'
        );
        expectSameEdit(text, out, data => {
            data.tables.b = { columns: [ID] };
        });
    });

    test('quotes names that need it', () => {
        expect(load(addTableYaml(SCHEMA, 'null', ID)).tables).toHaveProperty('null');
        expect(addTableYaml(SCHEMA, '2fa', ID)).toContain("    '2fa':");
        expect(addTableYaml(SCHEMA, 'order items', ID)).toContain('    order items:');
        expect(Object.keys(load(addTableYaml(SCHEMA, 'a: b', ID)).tables)).toContain('a: b');
    });

    test('keeps CRLF line endings', () => {
        const out = addTableYaml(SCHEMA.replace(/\n/g, '\r\n'), 'x', ID);
        expect(out.replace(/\r\n/g, '')).not.toContain('\n');
        expect(load(out).tables.x).toEqual({ columns: [ID] });
    });

    test('returns null for an existing table or no block-style tables', () => {
        expect(addTableYaml(SCHEMA, 'users', ID)).toBeNull();
        expect(addTableYaml('tables: { a: { columns: [] } }\n', 'b', ID)).toBeNull();
        expect(addTableYaml('settings:\n  detail_mode: simple\n', 'b', ID)).toBeNull();
    });
});

describe('renameTableYaml', () => {
    test('renames the table and every reference, keeping comments', () => {
        const out = renameTableYaml(SCHEMA, 'users', 'customers');
        expectSameEdit(SCHEMA, out, data => renameTableData(data, 'users', 'customers'));
        const data = load(out);
        // Self-reference, other tables' FKs, both group styles, view tables and positions
        expect(data.tables.customers.columns[1].foreign_key.table).toBe('customers');
        expect(data.tables.orders.columns[1].foreign_key.table).toBe('customers');
        expect(data.groups.sales.tables).toEqual(['customers', 'orders']);
        expect(data.groups.misc.tables).toEqual(['tags', 'customers']);
        expect(data.views.main.tables).toEqual(['customers', 'orders']);
        expect(Object.keys(data.views.main.positions)).toEqual(['customers', 'orders']);
        expect(out).toContain('table: customers # owner');
        expect(out).toContain('customers: { x: 0, y: 0 } # top left');
        expect(out).toContain('sales: # sales tables');
        expect(out).toContain('    # Customers\n    customers:\n');
        expect(out.split('\n').length).toBe(SCHEMA.split('\n').length);
    });

    test('renames block-style positions and quoted list items', () => {
        const out = renameTableYaml(SCHEMA, 'tags', 'labels');
        expectSameEdit(SCHEMA, out, data => renameTableData(data, 'tags', 'labels'));
        expect(out).toContain('            - labels # tag list');
        expect(out).toContain('            labels:\n                x: 5');
        const orders = renameTableYaml(SCHEMA, 'orders', 'purchases');
        expect(load(orders).groups.sales.tables).toEqual(['users', 'purchases']);
    });

    test('quotes names that need it', () => {
        const out = renameTableYaml(SCHEMA, 'users', 'true');
        expectSameEdit(SCHEMA, out, data => renameTableData(data, 'users', 'true'));
        expect(out).toContain("    'true':");
        expect(out).toContain("table: 'true' # owner");
        expect(out).toContain('tables: [\'true\', "orders"]');
    });

    test('matches a quoted table key', () => {
        const text = "tables:\n  'my table':\n    columns:\n      - name: id\n        type: INT\n";
        expect(Object.keys(load(renameTableYaml(text, 'my table', 't')).tables)).toEqual(['t']);
    });

    test('returns null for an unknown or taken name, or a flow-style reference', () => {
        expect(renameTableYaml(SCHEMA, 'nope', 'x')).toBeNull();
        expect(renameTableYaml(SCHEMA, 'users', 'orders')).toBeNull();
        const flowFk =
            'tables:\n  a:\n    columns:\n      - name: id\n        type: INT\n' +
            '  b:\n    columns:\n      - name: a_id\n        type: INT\n' +
            '        foreign_key: { table: a, column: id }\n';
        expect(renameTableYaml(flowFk, 'a', 'z')).toBeNull();
        const tablesBlock = SCHEMA.slice(SCHEMA.indexOf('\ntables:') + 1);
        const flowGroups = `groups: { g: { name: G, tables: [users] } }\n${tablesBlock}`;
        expect(renameTableYaml(flowGroups, 'users', 'z')).toBeNull();
        expect(renameTableYaml(flowGroups, 'tags', 'z')).not.toBeNull();
    });
});

describe('deleteTableYaml', () => {
    test('is refused while another table references it', () => {
        expect(deleteTableYaml(SCHEMA, 'users')).toBeNull();
    });

    test('removes the table and its group and view entries, keeping comments', () => {
        const out = deleteTableYaml(SCHEMA, 'orders');
        expectSameEdit(SCHEMA, out, data => deleteTableData(data, 'orders'));
        const data = load(out);
        expect(data.groups.sales.tables).toEqual(['users']);
        expect(data.views.main).toEqual({
            name: 'Main',
            tables: ['users'],
            positions: { users: { x: 0, y: 0 } },
        });
        expect(out).toContain('# top left');
        expect(out).toContain('# Customers');
        expect(out).not.toMatch(/\n\n\n/);
    });

    test('allows a self-reference and removes the comment directly above', () => {
        const withoutOrders = deleteTableYaml(SCHEMA, 'orders');
        const out = deleteTableYaml(withoutOrders, 'users');
        expectSameEdit(withoutOrders, out, data => deleteTableData(data, 'users'));
        expect(out).not.toContain('# Customers');
        expect(out).toContain('tables:\n    tags:');
        // The sales group is left empty; the main view had nothing else and is dropped
        expect(load(out).groups.sales.tables).toEqual([]);
        expect(Object.keys(load(out).views)).toEqual(['just_tags']);
    });

    test('drops a view left empty, then `views:` itself', () => {
        const out = deleteTableYaml(SCHEMA, 'tags');
        expectSameEdit(SCHEMA, out, data => deleteTableData(data, 'tags'));
        expect(load(out).groups.misc.tables).toEqual(['users']);
        expect(out).not.toContain('tag list');
        expect(out).not.toContain('just_tags');

        const text =
            'views:\n  v:\n    tables:\n      - b\n' +
            'tables:\n  a:\n    columns:\n      - name: id\n        type: INT\n  b:\n    columns:\n      - name: id\n        type: INT\n';
        const dropped = deleteTableYaml(text, 'b');
        expectSameEdit(text, dropped, data => deleteTableData(data, 'b'));
        expect(dropped).not.toContain('views');
    });

    test('empties a block-style group list as []', () => {
        const text =
            'groups:\n  g:\n    name: G\n    tables:\n      - b # only\n' +
            'tables:\n  a:\n    columns:\n      - name: id\n        type: INT\n  b:\n    columns:\n      - name: id\n        type: INT\n';
        const out = deleteTableYaml(text, 'b');
        expectSameEdit(text, out, data => deleteTableData(data, 'b'));
        expect(out).toContain('    tables: []\n');
    });

    test('returns null for an unknown table or a flow-style reference', () => {
        expect(deleteTableYaml(SCHEMA, 'nope')).toBeNull();
        const flowFk =
            'tables:\n  a:\n    columns:\n      - name: id\n        type: INT\n' +
            '  b:\n    columns:\n      - name: a_id\n        type: INT\n' +
            '        foreign_key: { table: a, column: id }\n';
        expect(deleteTableYaml(flowFk, 'a')).toBeNull();
    });
});

describe('setTableDescriptionYaml', () => {
    test('replaces a description, keeping its comment', () => {
        const out = setTableDescriptionYaml(SCHEMA, 'users', 'Buyers');
        expect(out).toContain('        description: Buyers # shown in header\n');
        expectSameEdit(SCHEMA, out, data => {
            data.tables.users.description = 'Buyers';
        });
    });

    test('adds one as the first key of the table', () => {
        const out = setTableDescriptionYaml(SCHEMA, 'orders', 'Placed orders');
        expect(out).toContain('    orders:\n        description: Placed orders\n        columns:');
        expectSameEdit(SCHEMA, out, data => {
            data.tables.orders = { description: 'Placed orders', ...data.tables.orders };
        });
    });

    test('removes it when empty', () => {
        const out = setTableDescriptionYaml(SCHEMA, 'users', '');
        expect(out).not.toContain('shown in header');
        expectSameEdit(SCHEMA, out, data => {
            delete data.tables.users.description;
        });
        expect(setTableDescriptionYaml(SCHEMA, 'orders', '')).toBe(SCHEMA);
    });

    test('quotes values that need it and handles quoted and block values', () => {
        const quoted =
            "tables:\n  t:\n    description: 'Order # ref' # note\n    columns:\n      - name: id\n        type: INT\n";
        const out = setTableDescriptionYaml(quoted, 't', "It's #1: the best");
        expect(out).toContain("description: 'It''s #1: the best' # note");
        expect(load(out).tables.t.description).toBe("It's #1: the best");

        const block =
            'tables:\n  t:\n    description: |\n      Line one\n      Line two\n    columns:\n      - name: id\n        type: INT\n';
        const replaced = setTableDescriptionYaml(block, 't', 'One line');
        expect(replaced).toContain('    description: One line\n    columns:');
        expect(load(replaced).tables.t).toEqual({
            description: 'One line',
            columns: [{ name: 'id', type: 'INT' }],
        });
    });

    test('returns null for an unknown table', () => {
        expect(setTableDescriptionYaml(SCHEMA, 'nope', 'x')).toBeNull();
    });
});

describe('sample schema table edits', () => {
    const sample = fs.readFileSync(path.join(process.cwd(), 'sample_er.yml'), 'utf8');
    const data = load(sample);
    const referenced = new Set(
        Object.values(data.tables).flatMap(t =>
            t.columns.filter(c => c.foreign_key).map(c => c.foreign_key.table)
        )
    );
    const grouped = Object.values(data.groups).flatMap(g => g.tables);

    test('renaming a grouped, referenced table changes only its name', () => {
        const name = grouped.find(t => referenced.has(t));
        expectSameEdit(sample, renameTableYaml(sample, name, 'renamed_table'), d =>
            renameTableData(d, name, 'renamed_table')
        );
    });

    test('deleting an unreferenced table changes only that table', () => {
        const name = Object.keys(data.tables).find(t => !referenced.has(t));
        expectSameEdit(sample, deleteTableYaml(sample, name), d => deleteTableData(d, name));
    });

    test('adding a table and setting a description change only those', () => {
        expectSameEdit(sample, addTableYaml(sample, 'zz_new', ID), d => {
            d.tables.zz_new = { columns: [ID] };
        });
        const first = Object.keys(data.tables)[0];
        expectSameEdit(sample, setTableDescriptionYaml(sample, first, 'New text'), d => {
            d.tables[first].description = 'New text';
        });
    });
});

describe('composite foreign keys (#173)', () => {
    const COMPOSITE = `tables:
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
            - columns: [order_id, line_no] # pair
              references:
                  table: order_lines # parent
                  columns:
                      - order_id
                      - line_no # second
              cardinality: many-to-one
    returns:
        columns:
            - name: order_id
              type: INT
            - name: line_no
              type: INT
        foreign_keys:
            - columns:
                  - order_id
                  - line_no
              references: { table: order_lines, columns: [order_id, line_no] }
`;

    const SELF = `tables:
    nodes:
        columns:
            - name: a
              type: INT
              primary_key: true
            - name: b
              type: INT
              primary_key: true
            - name: pa
              type: INT
            - name: pb
              type: INT
        foreign_keys:
            - columns: [pa, pb]
              references: { table: nodes, columns: [a, b] }
    other:
        columns:
            - name: id
              type: INT
`;

    describe('renameTableYaml', () => {
        test('renames block and flow-style references, keeping comments', () => {
            const out = renameTableYaml(COMPOSITE, 'order_lines', 'lines');
            expectSameEdit(COMPOSITE, out, data => renameTableData(data, 'order_lines', 'lines'));
            const data = load(out);
            expect(data.tables.shipments.foreign_keys[0].references.table).toBe('lines');
            expect(data.tables.returns.foreign_keys[0].references).toEqual({
                table: 'lines',
                columns: ['order_id', 'line_no'],
            });
            expect(out).toContain('table: lines # parent');
            expect(out).toContain('references: { table: lines, columns: [order_id, line_no] }');
        });

        test('renames a self-referencing composite FK', () => {
            const out = renameTableYaml(SELF, 'nodes', 'tree');
            expectSameEdit(SELF, out, data => renameTableData(data, 'nodes', 'tree'));
            expect(load(out).tables.tree.foreign_keys[0].references.table).toBe('tree');
        });

        test('falls back (null) when a flow-style entry it cannot read mentions the table', () => {
            const text = SELF.replace(
                /- columns: \[pa, pb\]\n {14}references: \{ table: nodes, columns: \[a, b\] \}/,
                '- { columns: [pa, pb], references: { table: nodes, columns: [a, b] } }'
            );
            expect(text).not.toBe(SELF);
            expect(renameTableYaml(text, 'nodes', 'tree')).toBeNull();
        });
    });

    describe('renameTableData', () => {
        test('updates composite references', () => {
            const data = load(COMPOSITE);
            renameTableData(data, 'order_lines', 'lines');
            expect(Object.keys(data.tables)).toEqual(['lines', 'shipments', 'returns']);
            expect(data.tables.shipments.foreign_keys[0].references.table).toBe('lines');
            expect(data.tables.returns.foreign_keys[0].references.table).toBe('lines');
        });
    });

    describe('deleteTableYaml', () => {
        test('is refused while another table references it through a composite FK', () => {
            expect(deleteTableYaml(COMPOSITE, 'order_lines')).toBeNull();
        });

        test('allows a composite self-reference', () => {
            const out = deleteTableYaml(SELF, 'nodes');
            expectSameEdit(SELF, out, data => deleteTableData(data, 'nodes'));
        });

        test('allows deleting the table that holds the composite FK', () => {
            const out = deleteTableYaml(COMPOSITE, 'returns');
            expectSameEdit(COMPOSITE, out, data => deleteTableData(data, 'returns'));
        });
    });

    describe('renameColumnYaml', () => {
        test('renames a referenced column in block and flow references.columns', () => {
            const out = renameColumnYaml(COMPOSITE, 'order_lines', 'line_no', 'line');
            expectSameEdit(COMPOSITE, out, data =>
                renameColumnData(data, 'order_lines', 'line_no', 'line')
            );
            const data = load(out);
            expect(data.tables.shipments.foreign_keys[0].references.columns).toEqual([
                'order_id',
                'line',
            ]);
            expect(data.tables.returns.foreign_keys[0].references.columns).toEqual([
                'order_id',
                'line',
            ]);
            // The FK columns of the other tables keep their own names
            expect(data.tables.shipments.foreign_keys[0].columns).toEqual(['order_id', 'line_no']);
            expect(out).toContain('- line # second');
        });

        test("renames the column in its own table's composite FK, flow or block list", () => {
            const flow = renameColumnYaml(COMPOSITE, 'shipments', 'order_id', 'oid');
            expectSameEdit(COMPOSITE, flow, data =>
                renameColumnData(data, 'shipments', 'order_id', 'oid')
            );
            expect(flow).toContain('- columns: [oid, line_no] # pair');

            const block = renameColumnYaml(COMPOSITE, 'returns', 'line_no', 'line');
            expectSameEdit(COMPOSITE, block, data =>
                renameColumnData(data, 'returns', 'line_no', 'line')
            );
            expect(load(block).tables.returns.foreign_keys[0].columns).toEqual([
                'order_id',
                'line',
            ]);
            // Only the returns table's own list changed
            expect(load(block).tables.shipments.foreign_keys[0].columns).toEqual([
                'order_id',
                'line_no',
            ]);
        });

        test('renames both sides of a composite self-reference', () => {
            const out = renameColumnYaml(SELF, 'nodes', 'a', 'x');
            expectSameEdit(SELF, out, data => renameColumnData(data, 'nodes', 'a', 'x'));
            expect(load(out).tables.nodes.foreign_keys[0].references.columns).toEqual(['x', 'b']);
        });
    });

    describe('renameColumnData', () => {
        test('also renames single-column FKs that point at the column', () => {
            const data = {
                tables: {
                    users: { columns: [{ name: 'id', type: 'INT' }] },
                    orders: {
                        columns: [
                            {
                                name: 'user_id',
                                type: 'INT',
                                foreign_key: { table: 'users', column: 'id' },
                            },
                        ],
                    },
                },
            };
            renameColumnData(data, 'users', 'id', 'user_key');
            expect(data.tables.users.columns[0].name).toBe('user_key');
            expect(data.tables.orders.columns[0].foreign_key.column).toBe('user_key');
        });
    });

    describe('deleteColumnYaml', () => {
        test('is refused while a composite FK lists or references the column', () => {
            expect(deleteColumnYaml(COMPOSITE, 'shipments', 'line_no')).toBeNull();
            expect(deleteColumnYaml(COMPOSITE, 'returns', 'order_id')).toBeNull();
            expect(deleteColumnYaml(COMPOSITE, 'order_lines', 'line_no')).toBeNull();
        });

        test('still deletes columns no composite FK uses', () => {
            const out = deleteColumnYaml(COMPOSITE, 'shipments', 'id');
            expectSameEdit(COMPOSITE, out, data => data.tables.shipments.columns.shift());
        });
    });
});

const TABLES_ONLY = SCHEMA.slice(SCHEMA.indexOf('\ntables:') + 1);

describe('addGroupYaml', () => {
    const group = { name: 'Billing', color: '#ff6b6b', tables: ['orders'] };

    test('appends after the last group, with a block list like its one, keeping comments', () => {
        const out = addGroupYaml(SCHEMA, 'billing', group);
        expect(out).toContain(
            "            - users\n    billing:\n        name: Billing\n        color: '#ff6b6b'\n        tables:\n            - orders\nviews:"
        );
        expectSameEdit(SCHEMA, out, data => addGroupData(data, 'billing', group));
        expect(out).toContain('sales: # sales tables');
        expect(out).toContain('- tags # tag list');
    });

    test('writes a flow list when the last group has one, and [] with no tables', () => {
        const text = `groups:\n  a:\n    name: A\n    tables: [x]\n${TABLES_ONLY}`;
        const out = addGroupYaml(text, 'b', { name: 'B', tables: ['users', 'tags'] });
        expect(out).toContain('    tables: [x]\n  b:\n    name: B\n    tables: [users, tags]\n');
        const empty = addGroupYaml(SCHEMA, 'empty', { name: 'Empty', tables: [] });
        expect(empty).toContain('    empty:\n        name: Empty\n        tables: []\nviews:');
        expectSameEdit(SCHEMA, empty, data =>
            addGroupData(data, 'empty', { name: 'Empty', tables: [] })
        );
        expect(validateYAML(load(empty)).valid).toBe(true);
    });

    test('separates the new group by a blank line when the groups are', () => {
        const text = `groups:\n  a:\n    name: A\n    tables: [x]\n\n  # Bee\n  b:\n    name: B\n    tables: [y]\n\n${TABLES_ONLY}`;
        const out = addGroupYaml(text, 'c', { name: 'C', tables: [] });
        expect(out).toContain('    tables: [y]\n\n  c:\n    name: C\n    tables: []\n\ntables:');
    });

    test('creates `groups:` before `tables:`, keeping a file header comment first', () => {
        const text = `# Shop\n${TABLES_ONLY}`;
        const out = addGroupYaml(text, 'g', group);
        expect(out.startsWith('# Shop\ngroups:\n    g:\n        name: Billing\n')).toBe(true);
        expect(out).toContain('        tables: [orders]\n\ntables:\n    # Customers\n    users:');
        expectSameEdit(text, out, data => addGroupData(data, 'g', group));
    });

    test('writes `groups:` above a comment heading the tables, after other keys', () => {
        const text = `settings:\n  detail_mode: simple\n\n# The tables\ntables:\n  a:\n    columns:\n      - name: id\n        type: INT\n`;
        const out = addGroupYaml(text, 'g', { name: 'G', tables: ['a'] });
        expect(out).toContain(
            'simple\n\ngroups:\n  g:\n    name: G\n    tables: [a]\n\n# The tables\ntables:'
        );
        expectSameEdit(text, out, data => addGroupData(data, 'g', { name: 'G', tables: ['a'] }));
        expect(Object.keys(load(out))).toEqual(['settings', 'groups', 'tables']);
    });

    test('fills a `groups:` key with no entries', () => {
        const text = `${TABLES_ONLY}groups:\n`;
        const out = addGroupYaml(text, 'g', group);
        expect(out).toContain('groups:\n    g:\n        name: Billing\n');
        expectSameEdit(text, out, data => addGroupData(data, 'g', group));
    });

    test('quotes names, keys and colours that need it', () => {
        const out = addGroupYaml(SCHEMA, '2fa', { name: 'true', color: '#000', tables: [] });
        expect(out).toContain("    '2fa':\n        name: 'true'\n        color: '#000'\n");
        expect(load(out).groups['2fa']).toEqual({ name: 'true', color: '#000', tables: [] });
    });

    test('keeps CRLF line endings', () => {
        const out = addGroupYaml(SCHEMA.replace(/\n/g, '\r\n'), 'g', group);
        expect(out.replace(/\r\n/g, '')).not.toContain('\n');
        expect(load(out).groups.g).toEqual(group);
    });

    test('returns null for an existing key or flow-style groups', () => {
        expect(addGroupYaml(SCHEMA, 'sales', group)).toBeNull();
        const flow = `groups: { a: { name: A, tables: [] } }\n${TABLES_ONLY}`;
        expect(addGroupYaml(flow, 'b', group)).toBeNull();
    });
});

describe('setGroupNameYaml', () => {
    test('changes the display name only, keeping comments', () => {
        const out = setGroupNameYaml(SCHEMA, 'sales', 'Sales & returns');
        expect(out).toContain("    sales: # sales tables\n        name: 'Sales & returns'\n");
        expectSameEdit(SCHEMA, out, data => setGroupNameData(data, 'sales', 'Sales & returns'));
        expect(out.split('\n').length).toBe(SCHEMA.split('\n').length);
    });

    test('keeps a comment on the name line and adds a missing name first', () => {
        const text = `groups:\n  g:\n    name: "G" # label\n    tables: []\n  h:\n    tables: []\n${TABLES_ONLY}`;
        expect(setGroupNameYaml(text, 'g', 'Gee')).toContain('    name: Gee # label\n');
        const added = setGroupNameYaml(text, 'h', 'Aitch');
        expect(added).toContain('  h:\n    name: Aitch\n    tables: []\n');
        expectSameEdit(text, added, data => setGroupNameData(data, 'h', 'Aitch'));
    });

    test('returns null for an unknown group or flow-style groups', () => {
        expect(setGroupNameYaml(SCHEMA, 'nope', 'x')).toBeNull();
        const flow = `groups: { a: { name: A, tables: [] } }\n${TABLES_ONLY}`;
        expect(setGroupNameYaml(flow, 'a', 'x')).toBeNull();
    });
});

describe('setGroupColorYaml', () => {
    test('adds a colour after the name', () => {
        const out = setGroupColorYaml(SCHEMA, 'misc', '#4caf50');
        expect(out).toContain("        name: Misc\n        color: '#4caf50'\n        tables:\n");
        expectSameEdit(SCHEMA, out, data => setGroupColorData(data, 'misc', '#4caf50'));
    });

    test('replaces an existing colour in place, keeping its comment', () => {
        const text = `groups:\n  g:\n    tables: []\n    color: "#111111" # brand\n${TABLES_ONLY}`;
        const out = setGroupColorYaml(text, 'g', '#222222');
        expect(out).toContain("    tables: []\n    color: '#222222' # brand\n");
        expectSameEdit(text, out, data => setGroupColorData(data, 'g', '#222222'));
    });

    test('adds a colour first when there is no name', () => {
        const text = `groups:\n  g:\n    tables: []\n${TABLES_ONLY}`;
        const out = setGroupColorYaml(text, 'g', '#123456');
        expect(out).toContain("  g:\n    color: '#123456'\n    tables: []\n");
        expectSameEdit(text, out, data => setGroupColorData(data, 'g', '#123456'));
    });

    test('returns null for an unknown group', () => {
        expect(setGroupColorYaml(SCHEMA, 'nope', '#000000')).toBeNull();
    });
});

describe('deleteGroupYaml', () => {
    test('removes the group and the comment directly above; its tables stay', () => {
        const text = `groups:\n  # First\n  a:\n    name: A\n    tables: [users]\n\n  # Second\n  b:\n    name: B\n    tables: [orders]\n${TABLES_ONLY}`;
        const out = deleteGroupYaml(text, 'b');
        expectSameEdit(text, out, data => deleteGroupData(data, 'b'));
        expect(out).not.toContain('Second');
        expect(out).toContain('  # First\n  a:');
        expect(out).toContain('    tables: [users]\n\ntables:');
        expect(Object.keys(load(out).tables)).toEqual(['users', 'orders', 'tags']);

        const first = deleteGroupYaml(text, 'a');
        expectSameEdit(text, first, data => deleteGroupData(data, 'a'));
        expect(first.startsWith('groups:\n  # Second\n  b:\n')).toBe(true);
    });

    test('removes a block-list group, keeping the file header comment', () => {
        const out = deleteGroupYaml(SCHEMA, 'misc');
        expectSameEdit(SCHEMA, out, data => deleteGroupData(data, 'misc'));
        expect(out).not.toContain('tag list');
        expect(out).toContain('        tables: [users, "orders"]\nviews:');
    });

    test('deleting the last group removes `groups:`, which still validates', () => {
        const once = deleteGroupYaml(SCHEMA, 'sales');
        const out = deleteGroupYaml(once, 'misc');
        expectSameEdit(once, out, data => deleteGroupData(data, 'misc'));
        expect(out).not.toContain('groups');
        expect(out.startsWith('# Shop\nviews:\n')).toBe(true);
        expect(validateYAML(load(out)).valid).toBe(true);
    });

    test('returns null for an unknown group or flow-style groups', () => {
        expect(deleteGroupYaml(SCHEMA, 'nope')).toBeNull();
        expect(deleteGroupYaml(TABLES_ONLY, 'nope')).toBeNull();
        const flow = `groups: { a: { name: A, tables: [] } }\n${TABLES_ONLY}`;
        expect(deleteGroupYaml(flow, 'a')).toBeNull();
    });
});

describe('moveTableToGroupYaml', () => {
    test('moves a table from a block list into a flow list, keeping comments', () => {
        const out = moveTableToGroupYaml(SCHEMA, 'tags', 'sales');
        expectSameEdit(SCHEMA, out, data => moveTableToGroupData(data, 'tags', 'sales'));
        expect(out).toContain('        tables: [users, "orders", tags]\n');
        expect(out).not.toContain('tag list');
        expect(load(out).groups.misc.tables).toEqual(['users']);
    });

    test('reads lists with dashes level with `tables:`', () => {
        const text = `groups:\n  g1:\n    name: G1\n    tables:\n    - users\n    - orders # o\n  g2:\n    name: G2\n    tables:\n    - tags\n${TABLES_ONLY}`;
        const moved = moveTableToGroupYaml(text, 'users', 'g2');
        expectSameEdit(text, moved, data => moveTableToGroupData(data, 'users', 'g2'));
        expect(moved).toContain('    tables:\n    - orders # o\n  g2:\n');
        expect(moved).toContain('    tables:\n    - tags\n    - users\n');
        const ungrouped = moveTableToGroupYaml(text, 'orders', null);
        expectSameEdit(text, ungrouped, data => moveTableToGroupData(data, 'orders', null));
    });

    test('appends to a block list with its dash indentation and comments intact', () => {
        const out = moveTableToGroupYaml(SCHEMA, 'orders', 'misc');
        expectSameEdit(SCHEMA, out, data => moveTableToGroupData(data, 'orders', 'misc'));
        expect(out).toContain(
            '            - tags # tag list\n            - users\n            - orders\nviews:'
        );
        expect(out).toContain('        tables: [users]\n');
    });

    test('ungroups a table from every group it is listed in', () => {
        const out = moveTableToGroupYaml(SCHEMA, 'users', null);
        expectSameEdit(SCHEMA, out, data => moveTableToGroupData(data, 'users', null));
        expect(load(out).groups.sales.tables).toEqual(['orders']);
        expect(load(out).groups.misc.tables).toEqual(['tags']);
        expect(out).toContain('- tags # tag list\nviews:');
    });

    test('writes an emptied block list as [] and appends to []', () => {
        const text = `groups:\n  a:\n    name: A\n    tables:\n      - users\n  b:\n    name: B\n    tables: []\n${TABLES_ONLY}`;
        const out = moveTableToGroupYaml(text, 'users', 'b');
        expect(out).toContain(
            '    name: A\n    tables: []\n  b:\n    name: B\n    tables: [users]\n'
        );
        expectSameEdit(text, out, data => moveTableToGroupData(data, 'users', 'b'));
        expect(validateYAML(load(out)).valid).toBe(true);
    });

    test('quotes table names that need it', () => {
        const text = `groups:\n  a:\n    name: A\n    tables:\n      - x\n${TABLES_ONLY}`;
        expect(moveTableToGroupYaml(text, 'true', 'a')).toContain("      - x\n      - 'true'\n");
        expect(moveTableToGroupYaml(SCHEMA, 'a b: c', 'sales')).toContain(
            'tables: [users, "orders", \'a b: c\']'
        );
    });

    test('ungrouping without `groups:` changes nothing; moving needs a known group', () => {
        expect(moveTableToGroupYaml(TABLES_ONLY, 'users', null)).toBe(TABLES_ONLY);
        expect(moveTableToGroupYaml(TABLES_ONLY, 'users', 'g')).toBeNull();
        expect(moveTableToGroupYaml(SCHEMA, 'users', 'nope')).toBeNull();
    });

    test('returns null when a flow-style group may list the table', () => {
        const flow = `groups:\n  a: { name: A, tables: [users] }\n  b:\n    name: B\n    tables: []\n${TABLES_ONLY}`;
        expect(moveTableToGroupYaml(flow, 'users', 'b')).toBeNull();
        expectSameEdit(flow, moveTableToGroupYaml(flow, 'tags', 'b'), data =>
            moveTableToGroupData(data, 'tags', 'b')
        );
    });
});

describe('sample schema group edits', () => {
    const sample = fs.readFileSync(path.join(process.cwd(), 'sample_er.yml'), 'utf8');
    const data = load(sample);
    const [firstKey, secondKey] = Object.keys(data.groups);
    const lastTable = Object.keys(data.tables).pop();
    const moved = data.groups[firstKey].tables[0];

    test('adding a group and moving tables change only those', () => {
        const group = { name: 'New', color: '#123456', tables: [lastTable] };
        expectSameEdit(sample, addGroupYaml(sample, 'zz_new', group), d =>
            addGroupData(d, 'zz_new', group)
        );
        expectSameEdit(sample, moveTableToGroupYaml(sample, moved, secondKey), d =>
            moveTableToGroupData(d, moved, secondKey)
        );
        expectSameEdit(sample, moveTableToGroupYaml(sample, moved, null), d =>
            moveTableToGroupData(d, moved, null)
        );
    });

    test('renaming and recolouring a group change only that group', () => {
        expectSameEdit(sample, setGroupNameYaml(sample, firstKey, 'Renamed'), d =>
            setGroupNameData(d, firstKey, 'Renamed')
        );
        expectSameEdit(sample, setGroupColorYaml(sample, firstKey, '#abcdef'), d =>
            setGroupColorData(d, firstKey, '#abcdef')
        );
    });

    test('deleting every group in turn leaves no `groups:` and no stray blank lines', () => {
        let text = sample;
        for (const key of Object.keys(data.groups)) {
            const next = deleteGroupYaml(text, key);
            expectSameEdit(text, next, d => deleteGroupData(d, key));
            expect(next).not.toMatch(/\n\s*\n\s*\n/);
            text = next;
        }
        expect(text).toMatch(/^tables:\r?\n/);
        expect(validateYAML(load(text)).valid).toBe(true);
    });
});

describe('renameColumnYaml - indexes (#174)', () => {
    const INDEXED = `tables:
    person:
        columns:
            - name: id
              type: INT
              primary_key: true
            - name: first_name
              type: TEXT
            - name: last_name
              type: TEXT
        indexes:
            - { columns: [last_name, first_name], name: ix_person_name } # flow
            - columns: [first_name] # block
              unique: true
            - columns:
                  - last_name
                  - first_name
    other:
        columns:
            - name: last_name
              type: TEXT
        indexes:
            - { columns: [last_name] }
`;

    test("renames the column in its own table's flow and block index entries", () => {
        const out = renameColumnYaml(INDEXED, 'person', 'last_name', 'surname');
        expectSameEdit(INDEXED, out, data =>
            renameColumnData(data, 'person', 'last_name', 'surname')
        );
        const data = load(out);
        expect(data.tables.person.indexes.map(ix => ix.columns)).toEqual([
            ['surname', 'first_name'],
            ['first_name'],
            ['surname', 'first_name'],
        ]);
        // Another table's index on a column of the same name is left alone
        expect(data.tables.other.indexes[0].columns).toEqual(['last_name']);
        expect(out).toContain('- { columns: [surname, first_name], name: ix_person_name } # flow');
        expect(out).toContain('- columns: [first_name] # block');
        expect(validateYAML(data).valid).toBe(true);
    });

    test('gives up when an index entry it cannot read names the column', () => {
        const text = INDEXED.replace(
            '- { columns: [last_name, first_name], name: ix_person_name } # flow',
            '- { columns: [last_name,\n                  first_name] }'
        );
        expect(load(text).tables.person.indexes[0].columns).toEqual(['last_name', 'first_name']);
        expect(renameColumnYaml(text, 'person', 'last_name', 'surname')).toBeNull();
    });
});

describe('index-aware column edits (#174)', () => {
    const TEXT = `tables:
    t:
        columns:
            - name: id
              type: INT
              primary_key: true
            - name: user_id
              type: INT
            - name: note
              type: TEXT
        indexes:
            - { columns: [user_id],
                name: ix_user_id }
`;

    test('renaming id is not stopped by an unreadable entry naming user_id', () => {
        const out = renameColumnYaml(TEXT, 't', 'id', 'pk');
        expectSameEdit(TEXT, out, data => renameColumnData(data, 't', 'id', 'pk'));
        expect(out).toContain('- { columns: [user_id],');
    });

    test('deleteColumnYaml refuses an indexed column but deletes others', () => {
        const flat = TEXT.replace(/,\s+name/, ', name');
        expect(deleteColumnYaml(flat, 't', 'user_id')).toBeNull();
        expect(load(deleteColumnYaml(flat, 't', 'note')).tables.t.columns).toHaveLength(2);
    });
});

describe("editing a table's columns together", () => {
    const {
        addColumnYaml: add,
        setColumnKeysYaml,
        reorderColumnsYaml,
        editColumnsYaml,
        editColumnsData,
    } = require('../js/yaml-edit.js');
    const yaml = require('js-yaml');
    const text = `# schema
tables:
  users:
    columns:
      # surrogate key
      - name: id
        type: INT
        primary_key: true # PK

      - name: email
        type: VARCHAR(255) # login
        description: |
          two
          lines
      - name: team_id
        type: INT
        foreign_key:
          table: teams # the team
          column: id
          on_delete: CASCADE
  teams:
    columns:
      - name: id
        type: INT
        primary_key: true
      - { name: flow, type: INT }
  logs:
    columns:
      - name: user_id
        type: INT
        foreign_key:
          table: users
          column: id
`;
    const column = (t, table, name) =>
        yaml.load(t).tables[table].columns.find(c => c.name === name);

    test('sets, replaces and removes attributes, keeping comments', () => {
        const result = setColumnKeysYaml(text, 'users', 'email', {
            type: 'TEXT',
            description: null,
            unique: true,
            default: "it's",
        });
        expect(column(result, 'users', 'email')).toEqual({
            name: 'email',
            type: 'TEXT',
            unique: true,
            default: "it's",
        });
        expect(result).toContain('type: TEXT # login');
        expect(setColumnKeysYaml(text, 'users', 'id', { primary_key: null })).not.toContain('# PK');
    });

    test('changes only what differs in a foreign key, or removes it', () => {
        const result = setColumnKeysYaml(text, 'users', 'team_id', {
            foreign_key: { table: 'teams', column: 'id', cardinality: 'one-to-one' },
        });
        expect(column(result, 'users', 'team_id').foreign_key).toEqual({
            table: 'teams',
            column: 'id',
            cardinality: 'one-to-one',
        });
        expect(result).toContain('table: teams # the team');
        const removed = setColumnKeysYaml(text, 'users', 'team_id', { foreign_key: null });
        expect(column(removed, 'users', 'team_id')).toEqual({ name: 'team_id', type: 'INT' });
    });

    test('adds a column with every kind of attribute', () => {
        const added = {
            name: 'boss_id',
            type: 'INT',
            not_null: true,
            foreign_key: { table: 'users', column: 'id', cardinality: 'many-to-one' },
        };
        expect(column(add(text, 'users', added), 'users', 'boss_id')).toEqual(added);
    });

    test('reorders columns with their comments', () => {
        const result = reorderColumnsYaml(text, 'users', ['email', 'id', 'team_id']);
        expect(yaml.load(result).tables.users.columns.map(c => c.name)).toEqual([
            'email',
            'id',
            'team_id',
        ]);
        expect(result).toMatch(/# surrogate key\n +- name: id/);
        expect(reorderColumnsYaml(text, 'users', ['id'])).toBeNull();
    });

    test('flow-style columns are left to the re-dump', () => {
        expect(setColumnKeysYaml(text, 'teams', 'flow', { type: 'TEXT' })).toBeNull();
    });

    test.each([
        [
            'rename, change, delete, add and reorder',
            [
                { source: null, name: 'email', changes: { type: 'TEXT', unique: true } },
                { source: 'team_id', name: 'squad_id', changes: { foreign_key: null } },
                { source: 'id', name: 'key', changes: { type: 'BIGINT' } },
            ],
        ],
        [
            'swap two names',
            [
                { source: 'id', name: 'team_id', changes: {} },
                { source: 'email', name: 'email', changes: {} },
                { source: 'team_id', name: 'id', changes: {} },
            ],
        ],
        ['replace every column', [{ source: null, name: 'id', changes: { type: 'INT' } }]],
    ])('text and data stay in step: %s', (_label, columns) => {
        const data = yaml.load(text);
        editColumnsData(data, 'users', columns);
        const result = editColumnsYaml(text, 'users', ['id', 'email', 'team_id'], columns);
        expect(yaml.load(result)).toEqual(data);
        expect(result.startsWith('# schema')).toBe(true);
    });

    test('references follow a renamed column', () => {
        const columns = ['id', 'email', 'team_id'].map(name => ({
            source: name,
            name: name === 'id' ? 'key' : name,
            changes: {},
        }));
        const result = editColumnsYaml(text, 'users', ['id', 'email', 'team_id'], columns);
        expect(column(result, 'logs', 'user_id').foreign_key.column).toBe('key');
    });
});
