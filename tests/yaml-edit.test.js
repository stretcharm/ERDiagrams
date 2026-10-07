// Tests for in-place column / foreign key edits of the YAML text

import fs from 'fs';
import path from 'path';
import {
    addColumnYaml,
    deleteColumnYaml,
    renameColumnYaml,
    setForeignKeyYaml,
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
