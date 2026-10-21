// Tests for in-place table / column / foreign key edits of the YAML text

import fs from 'fs';
import path from 'path';
import {
    addColumnYaml,
    addTableYaml,
    deleteColumnYaml,
    deleteTableData,
    deleteTableYaml,
    renameColumnData,
    renameColumnYaml,
    renameTableData,
    renameTableYaml,
    setForeignKeyYaml,
    setTableDescriptionYaml,
    yamlScalar,
} from '../js/yaml-edit.js';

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
