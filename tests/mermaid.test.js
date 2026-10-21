// Tests for Mermaid erDiagram converter

import { MermaidConverter } from '../js/mermaid.js';
import { validateYAML } from '../js/utils.js';

describe('MermaidConverter', () => {
    let converter;

    beforeEach(() => {
        converter = new MermaidConverter();
    });

    const sample = {
        groups: { core: { name: 'Core', tables: ['users'] } },
        tables: {
            users: {
                description: 'App users',
                columns: [
                    { name: 'id', type: 'INTEGER', primary_key: true, auto_increment: true },
                    {
                        name: 'email',
                        type: 'VARCHAR(255)',
                        unique: true,
                        not_null: true,
                        description: 'Login',
                    },
                ],
            },
            posts: {
                columns: [
                    { name: 'id', type: 'INTEGER', primary_key: true },
                    {
                        name: 'user_id',
                        type: 'INTEGER',
                        foreign_key: {
                            table: 'users',
                            column: 'id',
                            cardinality: 'many-to-one',
                            on_delete: 'CASCADE',
                        },
                    },
                    { name: 'price', type: 'DECIMAL(10,2)' },
                    { name: 'created_at', type: 'TIMESTAMP WITH TIME ZONE' },
                ],
            },
        },
    };

    describe('toMermaid', () => {
        test('emits entities, keys, comments and relationships', () => {
            const { text } = converter.toMermaid(sample);
            expect(text).toMatch(/^erDiagram\n/);
            expect(text).toContain('    users {');
            expect(text).toContain('        INTEGER id PK');
            expect(text).toContain('        VARCHAR(255) email UK "Login"');
            expect(text).toContain('        INTEGER user_id FK');
            expect(text).toContain('    users ||--o{ posts : "user_id"');
        });

        test('maps each cardinality', () => {
            const make = cardinality => ({
                tables: {
                    a: { columns: [{ name: 'id', type: 'INT', primary_key: true }] },
                    b: {
                        columns: [
                            {
                                name: 'a_id',
                                type: 'INT',
                                foreign_key: { table: 'a', column: 'id', cardinality },
                            },
                        ],
                    },
                },
            });
            expect(converter.toMermaid(make('many-to-one')).text).toContain('a ||--o{ b');
            expect(converter.toMermaid(make('one-to-one')).text).toContain('a ||--o| b');
            expect(converter.toMermaid(make('one-to-many')).text).toContain('a }o--|| b');
            expect(converter.toMermaid(make('many-to-many')).text).toContain('a }o--o{ b');
        });

        test('warns about unsupported features and sanitised types', () => {
            const { text, warnings } = converter.toMermaid({
                ...sample,
                views: { v: { tables: ['users'] } },
            });
            const all = warnings.join('\n');
            for (const lost of [
                'groups',
                'views',
                'table descriptions',
                'not_null',
                'auto_increment',
                'on_delete/on_update',
            ]) {
                expect(all).toContain(lost);
            }
            expect(text).toContain('DECIMAL(10,2) price');
            expect(text).toContain('TIMESTAMP_WITH_TIME_ZONE created_at');
            expect(all).toContain('posts.created_at');
            expect(all).not.toContain('posts.price');
        });

        test('quotes entity names Mermaid would reject', () => {
            const { text } = converter.toMermaid({
                tables: { 'sales.orders': { columns: [{ name: 'id', type: 'INT' }] } },
            });
            expect(text).toContain('"sales.orders" {');
        });

        test('no warnings for a plain schema', () => {
            const { warnings } = converter.toMermaid({
                tables: { a: { columns: [{ name: 'id', type: 'INT', primary_key: true }] } },
            });
            expect(warnings).toEqual([]);
        });
    });

    describe('parse', () => {
        test('parses entities, attributes, keys and comments', () => {
            const { tables, errors } = converter.parse(`erDiagram
    CUSTOMER {
        int id PK
        string email UK "Login address"
        string name
    }`);
            expect(errors).toEqual([]);
            expect(tables.CUSTOMER.columns).toEqual([
                { name: 'id', type: 'int', primary_key: true },
                { name: 'email', type: 'string', unique: true, description: 'Login address' },
                { name: 'name', type: 'string' },
            ]);
        });

        test('attaches FK to the many side using the FK-marked column', () => {
            const { tables, warnings } = converter.parse(`erDiagram
    CUSTOMER ||--o{ ORDER : places
    CUSTOMER {
        int id PK
    }
    ORDER {
        int id PK
        int cust_ref FK
    }`);
            expect(tables.ORDER.columns[1].foreign_key).toEqual({
                table: 'CUSTOMER',
                column: 'id',
                cardinality: 'many-to-one',
            });
            expect(tables.ORDER.columns[1]._fk).toBeUndefined();
            expect(warnings).toContain('Relationship labels are not kept: places');
        });

        test('handles reversed direction and one-to-one / many-to-many', () => {
            const { tables } = converter.parse(`erDiagram
    ORDER }|..|| CUSTOMER : ""
    A ||--|| B : x
    C }o--o{ D : y`);
            expect(tables.ORDER.columns.find(c => c.foreign_key).foreign_key.table).toBe(
                'CUSTOMER'
            );
            expect(tables.B.columns.find(c => c.foreign_key).foreign_key.cardinality).toBe(
                'one-to-one'
            );
            expect(tables.D.columns.find(c => c.foreign_key).foreign_key.cardinality).toBe(
                'many-to-many'
            );
        });

        test('synthesises missing FK columns and placeholder ids, with warnings', () => {
            const { tables, warnings } = converter.parse(`erDiagram
    CUSTOMER ||--o{ ORDER : places`);
            expect(tables.CUSTOMER.columns).toEqual([
                { name: 'id', type: 'INTEGER', primary_key: true },
            ]);
            expect(tables.ORDER.columns.map(c => c.name)).toEqual(['id', 'customer_id']);
            const all = warnings.join('\n');
            expect(all).toContain('added "customer_id"');
            expect(all).toContain('placeholder "id" column: CUSTOMER, ORDER');
        });

        test('matches FK column by <parent>_id convention', () => {
            const { tables } = converter.parse(`erDiagram
    users ||--o{ posts : writes
    users {
        int id PK
    }
    posts {
        int id PK
        int users_id
    }`);
            expect(tables.posts.columns[1].foreign_key.table).toBe('users');
        });

        test('supports aliases, quoted names, comments and front matter', () => {
            const { tables, errors } = converter.parse(`---
title: Shop
---
erDiagram
    %% a comment
    direction LR
    p[Person] {
        string name
    }
    "line item" {
        int qty
    }`);
            expect(errors).toEqual([]);
            expect(Object.keys(tables)).toEqual(['Person', 'line item']);
        });

        test('reports missing header and bad lines', () => {
            expect(converter.parse('CUSTOMER {\n}').errors.join()).toContain('erDiagram');
            expect(converter.parse('erDiagram\n    ??? nonsense ???').errors.join()).toContain(
                'Line 2'
            );
        });

        test('output passes the app YAML validator', () => {
            const { tables } = converter.parse(`erDiagram
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ LINE_ITEM : contains`);
            expect(validateYAML({ tables }).errors).toEqual([]);
        });
    });

    test('round trip preserves tables, columns, keys and cardinality', () => {
        const { text } = converter.toMermaid({
            tables: {
                users: {
                    columns: [
                        { name: 'id', type: 'INTEGER', primary_key: true },
                        { name: 'email', type: 'TEXT', unique: true, description: 'Login' },
                    ],
                },
                profiles: {
                    columns: [
                        { name: 'id', type: 'INTEGER', primary_key: true },
                        {
                            name: 'user_id',
                            type: 'INTEGER',
                            foreign_key: {
                                table: 'users',
                                column: 'id',
                                cardinality: 'one-to-one',
                            },
                        },
                    ],
                },
                posts: {
                    columns: [
                        { name: 'id', type: 'INTEGER', primary_key: true },
                        {
                            name: 'author_id',
                            type: 'INTEGER',
                            foreign_key: {
                                table: 'users',
                                column: 'id',
                                cardinality: 'many-to-one',
                            },
                        },
                    ],
                },
            },
        });
        const { tables, errors, warnings } = converter.parse(text);
        expect(errors).toEqual([]);
        expect(warnings).toEqual([]);
        expect(tables.users.columns[1]).toEqual({
            name: 'email',
            type: 'TEXT',
            unique: true,
            description: 'Login',
        });
        expect(tables.profiles.columns[1].foreign_key).toEqual({
            table: 'users',
            column: 'id',
            cardinality: 'one-to-one',
        });
        expect(tables.posts.columns[1].foreign_key).toEqual({
            table: 'users',
            column: 'id',
            cardinality: 'many-to-one',
        });
    });

    describe('review fixes', () => {
        test('name matches win over FK-marked fallback regardless of order', () => {
            const { tables } = converter.parse(`erDiagram
    ORDER {
        int customer_id FK
        int product_id FK
    }
    WAREHOUSE ||--o{ ORDER : stores
    PRODUCT ||--o{ ORDER : x
    CUSTOMER ||--o{ ORDER : y`);
            const byName = Object.fromEntries(
                tables.ORDER.columns.map(c => [c.name, c.foreign_key.table])
            );
            expect(byName).toEqual({
                customer_id: 'CUSTOMER',
                product_id: 'PRODUCT',
                warehouse_id: 'WAREHOUSE',
            });
        });

        test('accepts word and numeric cardinality aliases', () => {
            const { tables, errors } = converter.parse(`erDiagram
    CAR 1--0+ DRIVER : drives
    PERSON only one to zero or more PET : owns
    A many(0) optionally to 1 B : z`);
            expect(errors).toEqual([]);
            expect(tables.DRIVER.columns.find(c => c.foreign_key).foreign_key.table).toBe('CAR');
            expect(tables.PET.columns.find(c => c.foreign_key).foreign_key.table).toBe('PERSON');
            expect(tables.A.columns.find(c => c.foreign_key).foreign_key.table).toBe('B');
        });

        test('entity names that are Object.prototype keys are kept', () => {
            const { tables } = converter.parse(
                'erDiagram\n    constructor {\n        int a\n    }'
            );
            expect(Object.keys(tables)).toEqual(['constructor']);
        });

        test('export flattens multiline descriptions and uses sanitised names as labels', () => {
            const { text } = converter.toMermaid({
                tables: {
                    users: {
                        columns: [
                            { name: 'id', type: 'INT', primary_key: true, description: 'a\nb' },
                        ],
                    },
                    posts: {
                        columns: [
                            {
                                name: 'we"ird',
                                type: 'INT',
                                foreign_key: { table: 'users', column: 'id' },
                            },
                        ],
                    },
                },
            });
            expect(text).toContain('INT id PK "a b"');
            expect(text).toContain('users ||--o{ posts : "we_ird"');
        });

        test('export warns when an FK references a non-default column', () => {
            const { warnings } = converter.toMermaid({
                tables: {
                    users: {
                        columns: [
                            { name: 'id', type: 'INT', primary_key: true },
                            { name: 'email', type: 'TEXT', unique: true },
                        ],
                    },
                    posts: {
                        columns: [
                            {
                                name: 'user_email',
                                type: 'TEXT',
                                foreign_key: { table: 'users', column: 'email' },
                            },
                        ],
                    },
                },
            });
            expect(warnings.join('\n')).toContain('posts.user_email → users.email');
        });
    });
});

describe('MermaidConverter composite foreign keys (#173)', () => {
    const compositeSchema = {
        tables: {
            order_lines: {
                columns: [
                    { name: 'order_id', type: 'INT', primary_key: true },
                    { name: 'line_no', type: 'INT', primary_key: true },
                ],
            },
            shipments: {
                columns: [
                    { name: 'id', type: 'INT', primary_key: true },
                    { name: 'order_id', type: 'INT' },
                    { name: 'line_no', type: 'INT' },
                ],
                foreign_keys: [
                    {
                        columns: ['order_id', 'line_no'],
                        references: { table: 'order_lines', columns: ['order_id', 'line_no'] },
                        cardinality: 'many-to-one',
                        on_delete: 'CASCADE',
                    },
                ],
            },
        },
    };

    test('writes a composite FK as one relationship and marks its columns FK', () => {
        const { text, warnings } = new MermaidConverter().toMermaid(compositeSchema);
        expect(text).toContain('        INT order_id FK\n');
        expect(text).toContain('        INT line_no FK\n');
        expect(text.match(/order_lines \|\|--o\{ shipments/g)).toHaveLength(1);
        expect(text).toContain('order_lines ||--o{ shipments : "order_id, line_no"');
        expect(warnings.join('\n')).toContain(
            'Mermaid has no composite foreign keys; each was written as one relationship'
        );
    });
});
