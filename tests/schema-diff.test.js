// Tests for the schema diff and migration SQL generator

import fs from 'fs';
import path from 'path';
import {
    diffSchemas,
    hasChanges,
    diffMarks,
    describeChange,
    detectSchemaFormat,
    generateMigrationSQL,
} from '../js/schema-diff.js';
import { ExportManager } from '../js/export.js';

jest.mock('../js/utils.js', () => ({
    showToast: jest.fn(),
    downloadFile: jest.fn(),
}));

jest.mock('../js/diagram-renderer.js', () => ({
    diagramRenderer: {},
}));

const jsyaml = require('js-yaml');

const sql = new ExportManager();
const clone = value => JSON.parse(JSON.stringify(value));

const BASE = {
    tables: {
        users: {
            description: 'Accounts',
            columns: [
                { name: 'id', type: 'INTEGER', primary_key: true },
                { name: 'email', type: 'VARCHAR(255)' },
                { name: 'legacy', type: 'TEXT' },
            ],
        },
        orders: {
            columns: [
                { name: 'id', type: 'INTEGER', primary_key: true },
                {
                    name: 'user_id',
                    type: 'INTEGER',
                    foreign_key: { table: 'users', column: 'id', cardinality: 'many-to-one' },
                },
            ],
        },
        audit: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
    },
};

describe('diffSchemas', () => {
    test('identical schemas have no changes', () => {
        const diff = diffSchemas(BASE, clone(BASE));
        expect(diff).toEqual({ addedTables: [], removedTables: [], changedTables: [] });
        expect(hasChanges(diff)).toBe(false);
    });

    test('accepts bare tables mappings', () => {
        expect(hasChanges(diffSchemas(BASE.tables, clone(BASE.tables)))).toBe(false);
    });

    test('finds added and removed tables', () => {
        const next = clone(BASE);
        delete next.tables.audit;
        next.tables.payments = { columns: [{ name: 'id', type: 'INTEGER' }] };
        const diff = diffSchemas(BASE, next);
        expect(diff.addedTables).toEqual(['payments']);
        expect(diff.removedTables).toEqual(['audit']);
        expect(diff.changedTables).toEqual([]);
        expect(hasChanges(diff)).toBe(true);
    });

    test('finds added, removed and changed columns', () => {
        const next = clone(BASE);
        const users = next.tables.users;
        users.columns = users.columns.filter(c => c.name !== 'legacy');
        users.columns.push({ name: 'name', type: 'VARCHAR(100)' });
        users.columns[1].type = 'VARCHAR(320)';
        users.columns[1].not_null = true;
        users.columns[1].unique = true;
        users.columns[1].default = 'none';

        const [entry] = diffSchemas(BASE, next).changedTables;
        expect(entry.name).toBe('users');
        expect(entry.addedColumns).toEqual(['name']);
        expect(entry.removedColumns).toEqual(['legacy']);
        expect(entry.changedColumns).toEqual([
            {
                name: 'email',
                changes: [
                    { property: 'type', from: 'VARCHAR(255)', to: 'VARCHAR(320)' },
                    { property: 'not_null', from: false, to: true },
                    { property: 'unique', from: false, to: true },
                    { property: 'default', from: null, to: 'none' },
                ],
            },
        ]);
        expect(entry.description).toBeNull();
    });

    test('compares types case-insensitively and ignoring whitespace', () => {
        const next = clone(BASE);
        next.tables.users.columns[1].type = ' varchar( 255 ) ';
        next.tables.users.columns[0].type = 'integer';
        expect(hasChanges(diffSchemas(BASE, next))).toBe(false);
    });

    test('a primary key counts as NOT NULL', () => {
        const next = clone(BASE);
        next.tables.users.columns[0].not_null = true;
        expect(hasChanges(diffSchemas(BASE, next))).toBe(false);
    });

    test('detects primary key changes', () => {
        const next = clone(BASE);
        next.tables.audit.columns[0].primary_key = false;
        const changes = diffSchemas(BASE, next).changedTables[0].changedColumns[0].changes;
        expect(changes.map(c => c.property)).toEqual(['not_null', 'primary_key']);
    });

    test('detects FK target, cardinality and referential action changes', () => {
        const fkChange = mutate => {
            const next = clone(BASE);
            mutate(next.tables.orders.columns[1]);
            return diffSchemas(BASE, next).changedTables[0]?.changedColumns[0].changes[0];
        };
        expect(fkChange(c => (c.foreign_key.table = 'audit')).to.table).toBe('audit');
        expect(fkChange(c => (c.foreign_key.cardinality = 'one-to-one')).to.cardinality).toBe(
            'one-to-one'
        );
        expect(fkChange(c => (c.foreign_key.on_delete = 'cascade')).to.on_delete).toBe('CASCADE');
        expect(fkChange(c => (c.foreign_key.on_update = 'SET NULL')).to.on_update).toBe('SET NULL');
        const removed = fkChange(c => delete c.foreign_key);
        expect(removed.property).toBe('foreign_key');
        expect(removed.to).toBeNull();
        expect(removed.from).toEqual({
            table: 'users',
            column: 'id',
            cardinality: 'many-to-one',
            on_delete: null,
            on_update: null,
        });
    });

    test('referential actions compare case-insensitively', () => {
        const base = clone(BASE);
        base.tables.orders.columns[1].foreign_key.on_delete = 'cascade';
        const next = clone(BASE);
        next.tables.orders.columns[1].foreign_key.on_delete = 'CASCADE';
        expect(hasChanges(diffSchemas(base, next))).toBe(false);
    });

    test('reports table description changes', () => {
        const next = clone(BASE);
        next.tables.users.description = 'User accounts';
        expect(diffSchemas(BASE, next).changedTables[0].description).toEqual({
            from: 'Accounts',
            to: 'User accounts',
        });
    });

    test('matches names exactly (case-sensitive)', () => {
        const next = clone(BASE);
        next.tables.Audit = next.tables.audit;
        delete next.tables.audit;
        const diff = diffSchemas(BASE, next);
        expect(diff.addedTables).toEqual(['Audit']);
        expect(diff.removedTables).toEqual(['audit']);
    });
});

describe('sample_er.yml against a modified copy', () => {
    const sample = jsyaml.load(fs.readFileSync(path.join(process.cwd(), 'sample_er.yml'), 'utf8'));
    const modified = clone(sample);
    delete modified.tables.museum_user_bridge;
    modified.tables.audit_log = {
        columns: [{ name: 'id', type: 'INTEGER', primary_key: true }],
    };
    const users = modified.tables.users;
    users.columns = users.columns.filter(c => c.name !== 'password_hash');
    users.columns.push({ name: 'last_login', type: 'DATETIME' });
    users.columns.find(c => c.name === 'email').type = 'VARCHAR(320)';
    delete modified.tables.sessions.columns.find(c => c.name === 'username').foreign_key;
    modified.tables.units.columns.find(c => c.name === 'name').not_null = true;

    const diff = diffSchemas(sample, modified);

    test('lists every change', () => {
        expect(diff.addedTables).toEqual(['audit_log']);
        expect(diff.removedTables).toEqual(['museum_user_bridge']);
        expect(diff.changedTables.map(t => t.name)).toEqual(['users', 'sessions', 'units']);
        const [usersDiff, sessionsDiff, unitsDiff] = diff.changedTables;
        expect(usersDiff.addedColumns).toEqual(['last_login']);
        expect(usersDiff.removedColumns).toEqual(['password_hash']);
        expect(usersDiff.changedColumns).toEqual([
            {
                name: 'email',
                changes: [{ property: 'type', from: 'VARCHAR(255)', to: 'VARCHAR(320)' }],
            },
        ]);
        expect(sessionsDiff.changedColumns[0].name).toBe('username');
        expect(sessionsDiff.changedColumns[0].changes[0].property).toBe('foreign_key');
        expect(unitsDiff.changedColumns[0].changes).toEqual([
            { property: 'not_null', from: false, to: true },
        ]);
    });

    test('marks the affected tables and columns', () => {
        expect(diffMarks(diff)).toEqual({
            tables: {
                audit_log: 'added',
                users: 'changed',
                sessions: 'changed',
                units: 'changed',
            },
            columns: {
                users: { last_login: 'added', email: 'changed' },
                sessions: { username: 'changed' },
                units: { name: 'changed' },
            },
        });
    });
});

describe('describeChange', () => {
    test.each([
        [{ property: 'type', from: 'INT', to: 'BIGINT' }, 'type INT → BIGINT'],
        [{ property: 'not_null', from: false, to: true }, 'nullable → NOT NULL'],
        [{ property: 'not_null', from: true, to: false }, 'NOT NULL → nullable'],
        [{ property: 'primary_key', from: false, to: true }, 'became primary key'],
        [{ property: 'unique', from: true, to: false }, 'no longer unique'],
        [{ property: 'default', from: null, to: '0' }, 'default (none) → 0'],
        [
            {
                property: 'foreign_key',
                from: null,
                to: {
                    table: 'users',
                    column: 'id',
                    cardinality: 'many-to-one',
                    on_delete: 'CASCADE',
                },
            },
            'FK (none) → users.id (many-to-one, ON DELETE CASCADE)',
        ],
    ])('%j', (change, expected) => {
        expect(describeChange(change)).toBe(expected);
    });
});

describe('detectSchemaFormat', () => {
    test.each([
        ['', 'schema.sql', 'sql'],
        ['', 'model.mmd', 'mermaid'],
        ['', 'model.dbml', 'dbml'],
        ['erDiagram', 'model.yml', 'yaml'],
        ['', 'model.mermaid', 'mermaid'],
        ['CREATE TABLE t (id INT);', 'schema.YAML', 'yaml'],
        ['erDiagram\n  A ||--o{ B : has', undefined, 'mermaid'],
        ['Table users {\n  id int\n}', undefined, 'dbml'],
        ['CREATE TABLE t (id INT);', undefined, 'sql'],
        ['tables:\n  t: {}', undefined, 'yaml'],
    ])('%j / %s → %s', (text, fileName, expected) => {
        expect(detectSchemaFormat(text, fileName)).toBe(expected);
    });
});

describe('generateMigrationSQL', () => {
    const next = clone(BASE);
    delete next.tables.audit;
    next.tables.payments = { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] };
    const users = next.tables.users;
    users.columns = users.columns.filter(c => c.name !== 'legacy');
    users.columns.push({ name: 'name', type: 'VARCHAR(100)', not_null: true });
    users.columns[1].type = 'VARCHAR(320)';
    users.columns[1].not_null = true;
    users.columns[1].default = 'x';
    next.tables.orders.columns[1].foreign_key.on_delete = 'CASCADE';
    const diff = diffSchemas(BASE, next);
    const migrate = dialect => generateMigrationSQL(diff, next.tables, dialect, sql);

    test('marks the script as a starting point to review', () => {
        expect(migrate('postgresql')).toMatch(
            /^-- Migration .*\(postgresql\)\n-- Starting point only/
        );
    });

    test('reports no changes', () => {
        expect(generateMigrationSQL(diffSchemas(BASE, BASE), BASE.tables, 'mysql', sql)).toContain(
            '-- No changes.'
        );
    });

    test('postgresql', () => {
        const out = migrate('postgresql');
        expect(out).toContain('CREATE TABLE "payments" (');
        expect(out).not.toContain('-- Generated SQL Schema');
        expect(out).toContain('DROP TABLE "audit";');
        expect(out).toContain('ALTER TABLE "users" DROP COLUMN "legacy";');
        expect(out).toContain('ALTER TABLE "users" ADD COLUMN "name" VARCHAR(100) NOT NULL;');
        expect(out).toContain('ALTER TABLE "users" ALTER COLUMN "email" TYPE VARCHAR(320);');
        expect(out).toContain('ALTER TABLE "users" ALTER COLUMN "email" SET NOT NULL;');
        expect(out).toContain(`ALTER TABLE "users" ALTER COLUMN "email" SET DEFAULT 'x';`);
        expect(out).not.toContain('-- Review: email default');
        expect(out).toContain('ALTER TABLE "orders" DROP CONSTRAINT "fk_orders_user_id";');
        expect(out).toMatch(
            /ALTER TABLE "orders"\n {2}ADD CONSTRAINT "fk_orders_user_id"\n {2}FOREIGN KEY \("user_id"\)\n {2}REFERENCES "users" \("id"\)\n {2}ON DELETE CASCADE;/
        );
    });

    test('mysql', () => {
        const out = migrate('mysql');
        expect(out).toContain(
            "ALTER TABLE `users` MODIFY COLUMN `email` VARCHAR(320) NOT NULL DEFAULT 'x';"
        );
        expect(out).toContain('ALTER TABLE `orders` DROP FOREIGN KEY `fk_orders_user_id`;');
        expect(out).toContain('ALTER TABLE `users` ADD COLUMN `name` VARCHAR(100) NOT NULL;');
    });

    test('sqlserver', () => {
        const out = migrate('sqlserver');
        expect(out).toContain('ALTER TABLE [users] ALTER COLUMN [email] NVARCHAR(320) NOT NULL;');
        expect(out).toContain('ALTER TABLE [users] ADD [name] NVARCHAR(100) NOT NULL;');
        expect(out).toContain('ALTER TABLE [orders] DROP CONSTRAINT [fk_orders_user_id];');
    });

    test('default changes are scripted where the dialect allows it', () => {
        const base = clone(BASE);
        const changed = clone(BASE);
        const email = changed.tables.users.columns[1];
        email.default = 'a@b.c';
        const script = dialect =>
            generateMigrationSQL(diffSchemas(base, changed), changed.tables, dialect, sql);
        expect(script('postgresql')).toContain(
            `ALTER TABLE "users" ALTER COLUMN "email" SET DEFAULT 'a@b.c';`
        );
        expect(script('mysql')).toContain(
            "ALTER TABLE `users` ALTER COLUMN `email` SET DEFAULT 'a@b.c';"
        );
        expect(script('sqlserver')).toContain('-- Review: email default (none) → a@b.c');

        delete email.default;
        base.tables.users.columns[1].default = 'old';
        expect(script('postgresql')).toContain(
            'ALTER TABLE "users" ALTER COLUMN "email" DROP DEFAULT;'
        );
    });

    test('new columns carry their default', () => {
        const withDefault = clone(BASE);
        withDefault.tables.users.columns.push({
            name: 'active',
            type: 'BOOLEAN',
            not_null: true,
            default: 'true',
        });
        const out = generateMigrationSQL(
            diffSchemas(BASE, withDefault),
            withDefault.tables,
            'postgresql',
            sql
        );
        expect(out).toContain(
            'ALTER TABLE "users" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;'
        );
    });

    test('sqlite asks for a table rebuild instead of ALTER COLUMN', () => {
        const out = migrate('sqlite');
        expect(out).toContain(
            '-- SQLite: changing the type/nullability of email requires rebuilding the table'
        );
        expect(out).toContain(
            '-- SQLite: dropping the FK on user_id requires rebuilding the table'
        );
        expect(out).not.toMatch(/ALTER COLUMN|MODIFY COLUMN|DROP CONSTRAINT/);
        expect(out).toContain('ALTER TABLE "users" DROP COLUMN "legacy";');
    });
});

describe('review fixes', () => {
    test('tables named like Object.prototype members are diffed', () => {
        const oldData = { tables: { toString: { columns: [{ name: 'id', type: 'INT' }] } } };
        const newData = { tables: { constructor: { columns: [{ name: 'id', type: 'INT' }] } } };
        const diff = diffSchemas(oldData, newData);
        expect(diff.removedTables).toEqual(['toString']);
        expect(diff.addedTables).toEqual(['constructor']);
    });

    test('removed tables are dropped after FK changes that referenced them', () => {
        const oldData = {
            tables: {
                parent: { columns: [{ name: 'id', type: 'INT', primary_key: true }] },
                child: {
                    columns: [
                        { name: 'id', type: 'INT', primary_key: true },
                        {
                            name: 'parent_id',
                            type: 'INT',
                            foreign_key: { table: 'parent', column: 'id' },
                        },
                    ],
                },
            },
        };
        const newData = {
            tables: {
                child: {
                    columns: [
                        { name: 'id', type: 'INT', primary_key: true },
                        { name: 'parent_id', type: 'INT' },
                    ],
                },
            },
        };
        const out = generateMigrationSQL(
            diffSchemas(oldData, newData),
            newData.tables,
            'postgresql',
            sql
        );
        expect(out.indexOf('DROP CONSTRAINT')).toBeGreaterThan(-1);
        expect(out.indexOf('DROP TABLE "parent"')).toBeGreaterThan(out.indexOf('DROP CONSTRAINT'));
    });
});
