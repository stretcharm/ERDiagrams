// Tests for DBML converter

import fs from 'fs';
import path from 'path';
import { DbmlConverter } from '../js/dbml.js';
import { validateYAML } from '../js/utils.js';

const jsyaml = require('js-yaml');

describe('DbmlConverter', () => {
    let converter;

    beforeEach(() => {
        converter = new DbmlConverter();
    });

    const col = (result, table, name) => result.tables[table].columns.find(c => c.name === name);

    describe('parse', () => {
        test('parses tables, types and column settings', () => {
            const r = converter.parse(`
                Table users {
                    id integer [pk, increment]
                    email varchar(255) [unique, not null, note: 'Login email']
                    balance decimal(10, 4) [default: 0]
                    status varchar [default: 'active']
                    created timestamp [default: \`now()\`]
                    Note: 'App users'
                }`);
            expect(r.errors).toEqual([]);
            expect(r.tables.users.description).toBe('App users');
            expect(col(r, 'users', 'id')).toEqual({
                name: 'id',
                type: 'integer',
                primary_key: true,
                auto_increment: true,
            });
            expect(col(r, 'users', 'email')).toEqual({
                name: 'email',
                type: 'varchar(255)',
                unique: true,
                not_null: true,
                description: 'Login email',
            });
            expect(col(r, 'users', 'balance').type).toBe('decimal(10, 4)');
            expect(col(r, 'users', 'balance').default).toBe('0');
            expect(col(r, 'users', 'status').default).toBe('active');
            expect(col(r, 'users', 'created').default).toBe('now()');
        });

        test('accepts "primary key" and "null" settings', () => {
            const r = converter.parse('Table t { a int [primary key]\n b int [not null, null] }');
            expect(col(r, 't', 'a').primary_key).toBe(true);
            expect(col(r, 't', 'b').not_null).toBeUndefined();
        });

        test('handles quoted names, schema-qualified names and aliases', () => {
            const r = converter.parse(`
                Table "order items" { "item id" int [pk] }
                Table public.orders as O { id int [pk] }
                Ref: public.orders.id > "order items"."item id"
                Ref: O.id - "order items"."item id"`);
            expect(r.errors).toEqual([]);
            expect(Object.keys(r.tables)).toEqual(['order items', 'orders']);
            expect(col(r, 'orders', 'id').foreign_key).toEqual({
                table: 'order items',
                column: 'item id',
                cardinality: 'one-to-one',
            });
        });

        test('keeps quoted types and schema-qualified types', () => {
            const r = converter.parse('Table t { a "double precision"\n b public.my_enum }');
            expect(col(r, 't', 'a').type).toBe('double precision');
            expect(col(r, 't', 'b').type).toBe('public.my_enum');
        });

        test('ignores comments, enums, projects, indexes and standalone notes', () => {
            const r = converter.parse(`
                // line comment
                /* block
                   comment */
                Project p { database_type: 'PostgreSQL' }
                Enum status { active  // inline
                    "in active" }
                Note intro { 'hello // not a comment' }
                Table t {
                    id int [pk] // trailing
                    s status
                    indexes { (id, s) [unique] }
                }`);
            expect(r.errors).toEqual([]);
            expect(r.tables.t.columns.map(c => c.name)).toEqual(['id', 's']);
            expect(col(r, 't', 's').type).toBe('status');
        });

        test('does not treat // inside strings as a comment', () => {
            const r = converter.parse("Table t { a int [note: 'see http://x.y'] }");
            expect(col(r, 't', 'a').description).toBe('see http://x.y');
        });

        test('parses all inline ref operators', () => {
            const r = converter.parse(`
                Table a { id int [pk] }
                Table b {
                    c1 int [ref: > a.id]
                    c2 int [ref: < a.id]
                    c3 int [ref: - a.id]
                    c4 int [ref: <> a.id]
                }`);
            expect(r.errors).toEqual([]);
            const cards = ['c1', 'c3', 'c4'].map(n => col(r, 'b', n).foreign_key.cardinality);
            expect(cards).toEqual(['many-to-one', 'one-to-one', 'many-to-many']);
            expect(col(r, 'b', 'c2').foreign_key).toBeUndefined();
            expect(col(r, 'a', 'id').foreign_key).toEqual({
                table: 'b',
                column: 'c2',
                cardinality: 'many-to-one',
            });
            expect(col(r, 'b', 'c1').foreign_key).toMatchObject({ table: 'a', column: 'id' });
        });

        test('parses standalone Ref forms with referential actions', () => {
            const r = converter.parse(`
                Table a { id int [pk] }
                Table b { a_id int }
                Table c { a_id int }
                Ref fk_b: b.a_id > a.id [delete: cascade, update: set null]
                Ref {
                    c.a_id > a.id
                }`);
            expect(r.errors).toEqual([]);
            expect(col(r, 'b', 'a_id').foreign_key).toEqual({
                table: 'a',
                column: 'id',
                cardinality: 'many-to-one',
                on_delete: 'CASCADE',
                on_update: 'SET NULL',
            });
            expect(col(r, 'c', 'a_id').foreign_key.table).toBe('a');
        });

        test('supports composite refs in table.(a, b) form', () => {
            const r = converter.parse(`
                Table a { x int\n y int }
                Table b { x int\n y int }
                Table c { x int\n y int }
                Ref: b.(x, y) > public.a.(x, y)
                Ref { c.(x, y) > a.(x, y) }`);
            expect(r.errors).toEqual([]);
            expect(r.warnings).toEqual([]);
            // A composite ref is one table-level foreign_keys entry (#173)
            expect(r.tables.b.foreign_keys).toEqual([
                {
                    columns: ['x', 'y'],
                    references: { table: 'a', columns: ['x', 'y'] },
                    cardinality: 'many-to-one',
                },
            ]);
            expect(col(r, 'b', 'x').foreign_key).toBeUndefined();
            expect(r.tables.c.foreign_keys[0].references.table).toBe('a');
        });

        test('composite ref keeps referential actions and swaps sides for < (#173)', () => {
            const r = converter.parse(`
                Table a { x int\n y int }
                Table b { x int\n y int }
                Ref: a.(x, y) < b.(x, y) [delete: cascade, update: set null]`);
            expect(r.errors).toEqual([]);
            expect(r.tables.b.foreign_keys).toEqual([
                {
                    columns: ['x', 'y'],
                    references: { table: 'a', columns: ['x', 'y'] },
                    cardinality: 'many-to-one',
                    on_delete: 'CASCADE',
                    on_update: 'SET NULL',
                },
            ]);
            expect(r.tables.a.foreign_keys).toBeUndefined();
        });

        test('composite ref with an unknown column is skipped with a warning (#173)', () => {
            const r = converter.parse(`
                Table a { x int\n y int }
                Table b { x int\n y int }
                Ref: b.(x, z) > a.(x, y)`);
            expect(r.warnings).toEqual(['Ref b.x,z > a.x,y skipped: unknown column "z"']);
            expect(r.tables.b.foreign_keys).toBeUndefined();
        });

        test('reads primary keys from an indexes block (#173)', () => {
            const r = converter.parse(`
                Table t {
                    a int
                    "b c" int
                    d int
                    indexes {
                        (a, "b c") [pk]
                        d [unique]
                        (a, d) [name: 'ix']
                    }
                }
                Table u {
                    id int
                    indexes { id [pk] }
                }`);
            expect(r.errors).toEqual([]);
            expect(r.warnings).toEqual([]);
            expect(r.tables.t.columns.filter(c => c.primary_key).map(c => c.name)).toEqual([
                'a',
                'b c',
            ]);
            expect(col(r, 'u', 'id').primary_key).toBe(true);
        });

        test('puts the FK on the many side for <', () => {
            const r = converter.parse(`
                Table users { id int [pk] }
                Table posts { user_id int }
                Table tags { id int [pk]\n post_id int [ref: < posts.user_id] }
                Ref: users.id < posts.user_id`);
            expect(r.errors).toEqual([]);
            expect(col(r, 'users', 'id').foreign_key).toBeUndefined();
            expect(col(r, 'posts', 'user_id').foreign_key).toEqual({
                table: 'users',
                column: 'id',
                cardinality: 'many-to-one',
            });
        });

        test('parses TableGroups with colour and note', () => {
            const r = converter.parse(`
                Table a { id int }
                Table b { id int }
                TableGroup core [color: #4a9eff] {
                    a
                    public.b
                    Note: 'Core Tables'
                }
                TableGroup plain { a }`);
            expect(r.errors).toEqual([]);
            expect(r.groups.core).toEqual({
                name: 'Core Tables',
                tables: ['a', 'b'],
                color: '#4a9eff',
            });
            expect(r.groups.plain).toEqual({ name: 'plain', tables: ['a'] });
        });

        test('warns about refs and group members that cannot be resolved', () => {
            const r = converter.parse(`
                Table a { id int }
                Ref: a.id > ghost.id
                Ref: a.nope > a.id
                TableGroup g { a\n ghost }`);
            expect(r.errors).toEqual([]);
            expect(r.warnings.join('\n')).toMatch(/unknown table "ghost"/);
            expect(r.warnings.join('\n')).toMatch(/unknown column "nope"/);
            expect(r.groups.g.tables).toEqual(['a']);
        });

        test('adds a placeholder column to empty tables', () => {
            const r = converter.parse('Table empty {}');
            expect(r.tables.empty.columns).toHaveLength(1);
            expect(r.warnings[0]).toMatch(/placeholder/);
        });

        test('reports unrecognised statements with a line number', () => {
            const r = converter.parse('Table a { id int }\nbogus thing\nTable b { id int }');
            expect(r.errors).toHaveLength(1);
            expect(r.errors[0]).toMatch(/^Line 2: unrecognised statement "bogus"/);
            expect(Object.keys(r.tables)).toEqual(['a', 'b']);
        });

        test('reports a bad column and keeps parsing the rest of the table', () => {
            const r = converter.parse('Table a {\n id int\n [oops]\n name text\n}');
            expect(r.errors).toHaveLength(1);
            expect(r.errors[0]).toMatch(/^Line 3:/);
            expect(r.tables.a.columns.map(c => c.name)).toEqual(['id', 'name']);
        });

        test('reports unclosed tables, strings, comments and bad refs', () => {
            expect(converter.parse('Table a { id int').errors[0]).toMatch(/closing "}"/);
            expect(converter.parse("Table a { id int [note: 'x] }").errors[0]).toMatch(
                /unterminated string/
            );
            expect(converter.parse('/* never closed').errors[0]).toMatch(/unterminated/);
            const bad = converter.parse('Table a { id int }\nRef: a.id ?? a.id');
            expect(bad.errors[0]).toMatch(/relationship operator/);
            expect(converter.parse('Table a { id int [ref: a.id] }').errors[0]).toMatch(
                /invalid inline ref/
            );
            expect(converter.parse('Table a { id int }\nRef: a > a.id').errors[0]).toMatch(
                /table\.column/
            );
        });
    });

    describe('composite keys (#173)', () => {
        const data = {
            tables: {
                order_lines: {
                    columns: [
                        { name: 'order_id', type: 'INTEGER', primary_key: true },
                        { name: 'line no', type: 'INTEGER', primary_key: true },
                    ],
                },
                shipments: {
                    columns: [
                        { name: 'id', type: 'INTEGER', primary_key: true },
                        { name: 'order_id', type: 'INTEGER' },
                        { name: 'line_no', type: 'INTEGER' },
                    ],
                    foreign_keys: [
                        {
                            columns: ['order_id', 'line_no'],
                            references: { table: 'order_lines', columns: ['order_id', 'line no'] },
                            cardinality: 'one-to-one',
                            on_delete: 'CASCADE',
                        },
                    ],
                },
            },
        };

        test('writes a composite PK as an indexes block and a composite FK as one ref', () => {
            const { text, warnings } = converter.toDbml(data);
            expect(warnings).toEqual([]);
            expect(text).toContain('    order_id INTEGER\n');
            expect(text).toContain('    indexes {\n        (order_id, "line no") [pk]\n    }');
            expect(text).toContain('    id INTEGER [pk]\n');
            expect(text).toContain(
                'Ref: shipments.(order_id, line_no) - order_lines.(order_id, "line no") [delete: cascade]'
            );
            expect(text.match(/^Ref:/gm)).toHaveLength(1);
        });

        test('round-trips composite keys', () => {
            const r = converter.parse(converter.toDbml(data).text);
            expect(r.errors).toEqual([]);
            expect(r.warnings).toEqual([]);
            expect(r.tables).toEqual(data.tables);
            expect(validateYAML({ tables: r.tables }).valid).toBe(true);
        });
    });

    describe('toDbml', () => {
        const sample = {
            groups: { core: { name: 'Core', tables: ['users'], color: '#4a9eff' } },
            tables: {
                users: {
                    description: "App's users",
                    columns: [
                        { name: 'id', type: 'INTEGER', primary_key: true, auto_increment: true },
                        {
                            name: 'email',
                            type: 'VARCHAR(255)',
                            unique: true,
                            not_null: true,
                            default: 'a@b.c',
                            description: 'Login',
                        },
                    ],
                },
                'order items': {
                    columns: [
                        { name: 'id', type: 'DOUBLE PRECISION', primary_key: true },
                        {
                            name: 'user_id',
                            type: 'INTEGER',
                            foreign_key: {
                                table: 'users',
                                column: 'id',
                                cardinality: 'one-to-many',
                                on_delete: 'CASCADE',
                            },
                        },
                    ],
                },
            },
        };

        test('emits tables, settings, refs, notes and groups', () => {
            const { text, warnings } = converter.toDbml(sample);
            expect(warnings).toEqual([
                'DBML refs keep the FK on the many side, so one-to-many was written as many-to-one: order items.user_id',
            ]);
            expect(text).toContain('Table users {');
            expect(text).toContain('id INTEGER [pk, increment]');
            expect(text).toContain("email VARCHAR(255) [unique, not null, default: 'a@b.c'");
            expect(text).toContain("note: 'Login']");
            expect(text).toContain("Note: 'App\\'s users'");
            expect(text).toContain('Table "order items" {');
            expect(text).toContain('id "DOUBLE PRECISION" [pk]');
            expect(text).toContain('Ref: "order items".user_id > users.id [delete: cascade]');
            expect(text).toContain('TableGroup core [color: #4a9eff] {');
            expect(text).toContain("Note: 'Core'");
        });

        test('warns about settings, saved views and view overrides', () => {
            const { warnings } = converter.toDbml({
                settings: { detail_mode: 'simple' },
                views: { v: { tables: ['t'] } },
                tables: { t: { view: 'simple', columns: [{ name: 'a', type: 'int' }] } },
            });
            expect(warnings[0]).toMatch(/settings, views, per-table view overrides/);
        });

        test('quotes defaults appropriately', () => {
            expect(converter.defaultValue('42')).toBe('42');
            expect(converter.defaultValue('now()')).toBe('`now()`');
            expect(converter.defaultValue('x y')).toBe("'x y'");
        });
    });

    describe('round trip', () => {
        test('toDbml → parse restores the schema', () => {
            const data = {
                groups: { g: { name: 'G', tables: ['a'], color: '#ff0000' } },
                tables: {
                    a: {
                        description: 'Table A',
                        columns: [
                            { name: 'id', type: 'INTEGER', primary_key: true },
                            { name: 'n', type: 'TEXT', not_null: true, default: 'x\ny' },
                        ],
                    },
                    b: {
                        columns: [
                            {
                                name: 'a_id',
                                type: 'INTEGER',
                                foreign_key: {
                                    table: 'a',
                                    column: 'id',
                                    cardinality: 'many-to-many',
                                },
                            },
                        ],
                    },
                },
            };
            const r = converter.parse(converter.toDbml(data).text);
            expect(r.errors).toEqual([]);
            expect({ groups: r.groups, tables: r.tables }).toEqual(data);
        });

        test('sample_er.yml keeps tables, columns, FKs and groups', () => {
            const yaml = fs.readFileSync(path.join(process.cwd(), 'sample_er.yml'), 'utf8');
            const original = jsyaml.load(yaml);
            const { text } = converter.toDbml(original);
            const r = converter.parse(text);

            expect(r.errors).toEqual([]);
            expect(r.warnings).toEqual([]);
            expect(validateYAML({ tables: r.tables, groups: r.groups }).valid).toBe(true);
            expect(r.groups).toEqual(original.groups);
            expect(Object.keys(r.tables)).toEqual(Object.keys(original.tables));
            for (const [name, table] of Object.entries(original.tables)) {
                expect(r.tables[name].description).toBe(table.description);
                expect(r.tables[name].columns.map(c => [c.name, c.type])).toEqual(
                    table.columns.map(c => [c.name, c.type])
                );
                table.columns.forEach((c, i) => {
                    const got = r.tables[name].columns[i];
                    expect(got.foreign_key).toEqual(c.foreign_key);
                    expect(!!got.primary_key).toBe(!!c.primary_key);
                    expect(got.description).toBe(c.description);
                });
            }
        });
    });
});

describe('DbmlConverter - indexes (#174)', () => {
    const converter = new DbmlConverter();

    test('reads indexes blocks into the table indexes list', () => {
        const r = converter.parse(`
            Table person {
                id int
                first_name varchar
                "last name" varchar
                indexes {
                    id [pk]
                    ("last name", first_name) [name: 'ix_person_name', note: 'a, b']
                    first_name [unique]
                    (first_name, id) [unique, name: "uq_first"]
                    first_name
                }
            }`);
        expect(r.errors).toEqual([]);
        expect(r.warnings).toEqual([]);
        expect(r.tables.person.columns[0].primary_key).toBe(true);
        expect(r.tables.person.indexes).toEqual([
            { columns: ['last name', 'first_name'], name: 'ix_person_name' },
            { columns: ['first_name'], unique: true },
            { columns: ['first_name', 'id'], unique: true, name: 'uq_first' },
            { columns: ['first_name'] },
        ]);
        expect(validateYAML({ tables: r.tables }).valid).toBe(true);
    });

    test('skips expression indexes and unknown columns with a warning', () => {
        const r = converter.parse(`
            Table t {
                a int
                indexes {
                    \`lower(a)\`
                    (a, b) [unique]
                }
            }`);
        expect(r.errors).toEqual([]);
        expect(r.tables.t.indexes).toBeUndefined();
        expect(r.warnings).toEqual([
            'Index "`lower(a)`" skipped: expression indexes are not supported',
            'Index "(a, b) [unique]" skipped: unknown column "b"',
        ]);
    });

    test('writes indexes after a composite primary key and round-trips them', () => {
        const tables = {
            lines: {
                columns: [
                    { name: 'order_id', type: 'INTEGER', primary_key: true },
                    { name: 'line no', type: 'INTEGER', primary_key: true },
                    { name: 'sku', type: 'TEXT' },
                ],
                indexes: [
                    { columns: ['sku'] },
                    { columns: ['sku', 'line no'], unique: true, name: "uq_sku's" },
                ],
            },
        };
        const { text, warnings } = converter.toDbml({ tables });
        expect(warnings).toEqual([]);
        expect(text).toContain(
            '    indexes {\n' +
                '        (order_id, "line no") [pk]\n' +
                '        sku\n' +
                `        (sku, "line no") [unique, name: 'uq_sku\\'s']\n` +
                '    }'
        );
        const r = converter.parse(text);
        expect(r.errors).toEqual([]);
        expect(r.tables).toEqual(tables);
    });
});

describe('DbmlConverter - quoted index settings and names (#174)', () => {
    const converter = new DbmlConverter();

    test('respects quotes in settings and column names', () => {
        const r = converter.parse(`
            Table t {
                "a, b" int
                c int
                indexes {
                    c [name: 'ix[1]']
                    ("a, b", c) [unique, name: "ix, 2", note: 'x] y']
                    ( c , "a, b" )[ name: 'ix3' ] // comment
                }
            }`);
        expect(r.errors).toEqual([]);
        expect(r.warnings).toEqual([]);
        expect(r.tables.t.indexes).toEqual([
            { columns: ['c'], name: 'ix[1]' },
            { columns: ['a, b', 'c'], unique: true, name: 'ix, 2' },
            { columns: ['c', 'a, b'], name: 'ix3' },
        ]);
    });
});

describe('DbmlConverter - enums and notes (#175)', () => {
    const converter = new DbmlConverter();
    const dbml = `
Project shop {
    database_type: 'PostgreSQL'
    Note: '''
The shop's schema
'''
}

Note sticky [color: #fff] {
    'Remember the refunds'
}

enum public.order_status {
    pending [note: 'waiting for payment']
    "in progress"
    shipped
}

Table orders {
    id int [pk]
    status public.order_status [not null, default: 'pending']
}
`;

    test('imports enum blocks, enum column types and notes', () => {
        const result = converter.parse(dbml);
        expect(result.errors).toEqual([]);
        expect(result.enums).toEqual({ order_status: ['pending', 'in progress', 'shipped'] });
        expect(result.tables.orders.columns[1]).toMatchObject({
            type: 'order_status',
            not_null: true,
            default: 'pending',
        });
        expect(result.description).toBe("The shop's schema\n\nRemember the refunds");
    });

    test('a schema with no notes has no description', () => {
        expect(converter.parse('Table t {\n  id int [pk]\n}').description).toBeUndefined();
    });

    test('round-trips enums and the description through export and import', () => {
        const data = {
            description: "Line one\nit's line two",
            enums: { order_status: ['pending', 'in progress', '1'], 'Odd Name': ['a'] },
            tables: {
                orders: {
                    columns: [
                        { name: 'id', type: 'int', primary_key: true },
                        { name: 'status', type: 'order_status' },
                        { name: 'odd', type: 'Odd Name' },
                    ],
                },
            },
        };
        const { text, warnings } = converter.toDbml(data);
        expect(warnings).toEqual([]);
        expect(text).toContain("Project schema {\n    Note: 'Line one\\nit\\'s line two'\n}");
        expect(text).toContain('enum order_status {\n    pending\n    "in progress"\n    "1"\n}');
        expect(text).toContain('enum "Odd Name" {\n    a\n}');

        const back = converter.parse(text);
        expect(back.errors).toEqual([]);
        expect(back.enums).toEqual(data.enums);
        expect(back.description).toBe(data.description);
        expect(back.tables.orders.columns.map(c => c.type)).toEqual([
            'int',
            'order_status',
            'Odd Name',
        ]);
        expect(validateYAML({ ...back, groups: undefined }).warnings).toEqual([]);
    });

    test('an enum with no values is skipped with a warning', () => {
        const result = converter.parse('enum empty {\n}\nTable t {\n  id int [pk]\n}');
        expect(result.enums).toEqual({});
        expect(result.warnings).toContain('enum "empty" has no values and was skipped');
    });
});
