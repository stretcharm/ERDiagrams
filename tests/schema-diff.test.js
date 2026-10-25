// Tests for the schema diff and migration SQL generator

import fs from 'fs';
import path from 'path';
import {
    diffSchemas,
    hasChanges,
    diffMarks,
    describeChange,
    describeForeignKey,
    describeIndex,
    describeEnumChange,
    detectSchemaFormat,
    generateMigrationSQL,
} from '../js/schema-diff.js';
import { ExportManager } from '../js/export.js';

jest.mock('../js/utils.js', () => ({
    showToast: jest.fn(),
    downloadFile: jest.fn(),
    tableForeignKeys: jest.requireActual('../js/utils.js').tableForeignKeys,
    tableIndexes: jest.requireActual('../js/utils.js').tableIndexes,
    enumValues: jest.requireActual('../js/utils.js').enumValues,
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
        expect(diff).toEqual({
            addedTables: [],
            removedTables: [],
            changedTables: [],
            enums: { added: [], removed: [], changed: [] },
        });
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

describe('composite foreign keys (#173)', () => {
    const base = {
        tables: {
            lines: {
                columns: [
                    { name: 'order_id', type: 'INT', primary_key: true },
                    { name: 'line_no', type: 'INT', primary_key: true },
                ],
            },
            notes: {
                columns: [
                    { name: 'id', type: 'INT', primary_key: true },
                    { name: 'order_id', type: 'INT' },
                    { name: 'line_no', type: 'INT' },
                ],
            },
        },
    };
    const compositeFk = {
        columns: ['order_id', 'line_no'],
        references: { table: 'lines', columns: ['order_id', 'line_no'] },
        cardinality: 'many-to-one',
    };
    const withFk = fk => {
        const data = clone(base);
        data.tables.notes.foreign_keys = [fk];
        return data;
    };

    test('reports an added composite FK on the table', () => {
        const [entry] = diffSchemas(base, withFk(compositeFk)).changedTables;
        expect(entry.name).toBe('notes');
        expect(entry.changedColumns).toEqual([]);
        expect(entry.addedForeignKeys).toEqual([
            {
                columns: ['order_id', 'line_no'],
                table: 'lines',
                refColumns: ['order_id', 'line_no'],
                cardinality: 'many-to-one',
                on_delete: null,
                on_update: null,
            },
        ]);
        expect(entry.removedForeignKeys).toEqual([]);
        expect(describeForeignKey(entry.addedForeignKeys[0])).toBe(
            '(order_id, line_no) → lines (order_id, line_no) (many-to-one)'
        );
    });

    test('an unchanged composite FK is no change; action case is ignored', () => {
        const a = withFk({ ...compositeFk, on_delete: 'cascade' });
        const b = withFk({ ...compositeFk, on_delete: 'CASCADE' });
        expect(hasChanges(diffSchemas(a, b))).toBe(false);
    });

    test('a changed composite FK is removed and added, and the migration drops then adds it', () => {
        const next = withFk({ ...compositeFk, on_delete: 'CASCADE' });
        const diff = diffSchemas(withFk(compositeFk), next);
        const [entry] = diff.changedTables;
        expect(entry.removedForeignKeys).toHaveLength(1);
        expect(entry.addedForeignKeys[0].on_delete).toBe('CASCADE');

        const out = generateMigrationSQL(diff, next.tables, 'postgresql', sql);
        const drop = 'ALTER TABLE "notes" DROP CONSTRAINT "fk_notes_order_id_line_no";';
        const add =
            'ALTER TABLE "notes"\n  ADD CONSTRAINT "fk_notes_order_id_line_no"\n' +
            '  FOREIGN KEY ("order_id", "line_no")\n' +
            '  REFERENCES "lines" ("order_id", "line_no")\n  ON DELETE CASCADE;';
        expect(out).toContain(drop);
        expect(out).toContain(add);
        expect(out.indexOf(drop)).toBeLessThan(out.indexOf(add));

        const mysql = generateMigrationSQL(diff, next.tables, 'mysql', sql);
        expect(mysql).toContain('DROP FOREIGN KEY `fk_notes_order_id_line_no`;');
        expect(generateMigrationSQL(diff, next.tables, 'sqlite', sql)).toContain(
            '-- SQLite: adding the FK on (order_id, line_no) requires rebuilding the table'
        );
    });

    test('a removed composite FK is dropped before its columns', () => {
        const next = clone(base);
        next.tables.notes.columns = next.tables.notes.columns.slice(0, 1);
        const out = generateMigrationSQL(
            diffSchemas(withFk(compositeFk), next),
            next.tables,
            'postgresql',
            sql
        );
        const drop = out.indexOf('DROP CONSTRAINT "fk_notes_order_id_line_no"');
        expect(drop).toBeGreaterThan(-1);
        expect(drop).toBeLessThan(out.indexOf('DROP COLUMN "order_id"'));
    });
});

describe('indexes (#174)', () => {
    const base = {
        tables: {
            person: {
                columns: [
                    { name: 'id', type: 'INT', primary_key: true },
                    { name: 'first_name', type: 'TEXT' },
                    { name: 'last_name', type: 'TEXT' },
                ],
                indexes: [{ columns: ['last_name', 'first_name'], name: 'ix_person_name' }],
            },
        },
    };
    const withIndexes = indexes => {
        const data = clone(base);
        data.tables.person.indexes = indexes;
        return data;
    };

    test('reports added and removed indexes; unchanged ones are no change', () => {
        expect(hasChanges(diffSchemas(base, clone(base)))).toBe(false);
        const next = withIndexes([{ columns: ['first_name'], unique: true }]);
        const [entry] = diffSchemas(base, next).changedTables;
        expect(entry.name).toBe('person');
        expect(entry.addedIndexes).toEqual([{ columns: ['first_name'], unique: true, name: null }]);
        expect(entry.removedIndexes).toEqual([
            { columns: ['last_name', 'first_name'], unique: false, name: 'ix_person_name' },
        ]);
        expect(describeIndex(entry.addedIndexes[0])).toBe('(first_name) unique');
        expect(describeIndex(entry.removedIndexes[0])).toBe(
            'ix_person_name (last_name, first_name)'
        );
    });

    test('the migration drops removed indexes first and creates added ones', () => {
        const next = withIndexes([{ columns: ['first_name'], unique: true }]);
        next.tables.person.columns.pop();
        const diff = diffSchemas(base, next);
        const out = generateMigrationSQL(diff, next.tables, 'postgresql', sql);
        const drop = out.indexOf('DROP INDEX "ix_person_name";');
        expect(drop).toBeGreaterThan(-1);
        expect(drop).toBeLessThan(out.indexOf('DROP COLUMN "last_name"'));
        expect(out).toContain(
            'CREATE UNIQUE INDEX "uq_person_first_name" ON "person" ("first_name");'
        );
        expect(generateMigrationSQL(diff, next.tables, 'mysql', sql)).toContain(
            'DROP INDEX `ix_person_name` ON `person`;'
        );
    });
});

describe('index migration matches the SQL export (#174)', () => {
    const base = {
        tables: {
            customers: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
            orders: {
                columns: [
                    { name: 'id', type: 'INTEGER', primary_key: true },
                    {
                        name: 'customer_id',
                        type: 'INTEGER',
                        foreign_key: { table: 'customers', column: 'id' },
                    },
                ],
            },
        },
    };
    const withIndexes = indexes => {
        const data = clone(base);
        data.tables.orders.indexes = indexes;
        return data;
    };
    const migrate = (from, to, dialect = 'postgresql') =>
        generateMigrationSQL(diffSchemas(from, to), to.tables, dialect, sql);

    test('an unnamed index on the FK columns is the FK index the export already makes', () => {
        const next = withIndexes([{ columns: ['customer_id'] }]);
        expect(hasChanges(diffSchemas(base, next))).toBe(true);
        expect(migrate(base, next)).not.toContain('INDEX');
        expect(migrate(next, base, 'mysql')).not.toContain('INDEX');
    });

    test('a named index replacing the FK index is created before the FK index is dropped', () => {
        const next = withIndexes([{ columns: ['customer_id', 'id'], name: 'ix_cust' }]);
        const out = migrate(base, next, 'mysql');
        const create = out.indexOf('CREATE INDEX `ix_cust` ON `orders` (`customer_id`, `id`);');
        const drop = out.indexOf('DROP INDEX `idx_orders_customer_id` ON `orders`;');
        expect(create).toBeGreaterThan(-1);
        expect(drop).toBeGreaterThan(create);

        // And back: the FK gets its own index again
        expect(migrate(next, base)).toContain(
            'CREATE INDEX "idx_orders_customer_id" ON "orders" ("customer_id");'
        );
        expect(migrate(next, base)).toContain('DROP INDEX "ix_cust";');
    });

    test('an index whose name is reused is dropped before it is recreated', () => {
        const from = withIndexes([{ columns: ['id'], name: 'ix' }]);
        const to = withIndexes([{ columns: ['id'], name: 'ix', unique: true }]);
        const out = migrate(from, to);
        expect(out.indexOf('DROP INDEX "ix";')).toBeGreaterThan(-1);
        expect(out.indexOf('DROP INDEX "ix";')).toBeLessThan(
            out.indexOf('CREATE UNIQUE INDEX "ix" ON "orders" ("id");')
        );
    });

    test('on MySQL a reused name on the FK index is replaced in one statement', () => {
        const from = withIndexes([{ columns: ['customer_id'], name: 'ix' }]);
        const to = withIndexes([{ columns: ['customer_id', 'id'], name: 'ix' }]);
        const out = migrate(from, to, 'mysql');
        expect(out).toContain(
            'ALTER TABLE `orders` DROP INDEX `ix`, ADD INDEX `ix` (`customer_id`, `id`);'
        );
        expect(out).not.toContain('DROP INDEX `ix` ON');
    });

    test('the FK index replacing a covering index on a removed column comes first', () => {
        const from = withIndexes([{ columns: ['customer_id', 'note'] }]);
        from.tables.orders.columns.push({ name: 'note', type: 'TEXT' });
        const out = migrate(from, base, 'mysql');
        const create = out.indexOf(
            'CREATE INDEX `idx_orders_customer_id` ON `orders` (`customer_id`);'
        );
        const drop = out.indexOf('DROP INDEX `idx_orders_customer_id_note` ON `orders`;');
        expect(create).toBeGreaterThan(-1);
        expect(drop).toBeGreaterThan(create);
        expect(out.indexOf('DROP COLUMN `note`')).toBeGreaterThan(drop);
    });
});

describe('enum types (#175)', () => {
    const model = (enums, extraColumns = []) => ({
        enums,
        tables: {
            orders: {
                columns: [
                    { name: 'id', type: 'INT', primary_key: true },
                    { name: 'status', type: 'order_status', not_null: true, default: 'pending' },
                    ...extraColumns,
                ],
            },
        },
    });
    const base = model({ order_status: ['pending', 'shipped'], old_enum: ['x'] });
    const migrate = (oldData, newData, dialect) =>
        generateMigrationSQL(
            diffSchemas(oldData, newData),
            newData.tables,
            dialect,
            sql,
            newData.enums
        );

    test('reports added, removed and changed enums', () => {
        const current = model({ order_status: ['pending', 'paid', 'shipped'], mood: ['ok'] });
        const diff = diffSchemas(base, current);
        expect(diff.enums).toEqual({
            added: ['mood'],
            removed: ['old_enum'],
            changed: [
                {
                    name: 'order_status',
                    from: ['pending', 'shipped'],
                    to: ['pending', 'paid', 'shipped'],
                },
            ],
        });
        expect(diff.changedTables).toEqual([]);
        expect(hasChanges(diff)).toBe(true);
        expect(describeEnumChange(diff.enums.changed[0])).toBe(
            'values pending, shipped → pending, paid, shipped'
        );
        expect(hasChanges(diffSchemas(base, clone(base)))).toBe(false);
    });

    test('PostgreSQL creates, extends and drops types', () => {
        const current = model(
            { order_status: ['new', 'pending', 'paid', 'shipped', 'returned'], mood: ['ok'] },
            [{ name: 'feeling', type: 'mood' }]
        );
        const out = migrate(base, current, 'postgresql');
        expect(out).toContain(`-- Enum types\nCREATE TYPE "mood" AS ENUM ('ok');`);
        expect(out).toContain(`ALTER TYPE "order_status" ADD VALUE 'new' BEFORE 'pending';`);
        expect(out).toContain(`ALTER TYPE "order_status" ADD VALUE 'paid' BEFORE 'shipped';`);
        expect(out).toContain(`ALTER TYPE "order_status" ADD VALUE 'returned';`);
        expect(out).toContain('ALTER TABLE "orders" ADD COLUMN "feeling" "mood";');
        expect(out).toMatch(/-- Removed enum types\nDROP TYPE "old_enum";\n$/);
        expect(out.indexOf('CREATE TYPE')).toBeLessThan(out.indexOf('ADD COLUMN'));
    });

    test('PostgreSQL leaves removed or reordered values for review', () => {
        const out = migrate(base, model({ order_status: ['shipped', 'pending'] }), 'postgresql');
        expect(out).toContain(
            '-- Review: enum order_status values pending, shipped → shipped, pending; PostgreSQL cannot remove or reorder enum values, so the type must be recreated'
        );
        expect(out).not.toContain('ALTER TYPE');
    });

    test('new tables use new enums without creating the types twice', () => {
        const current = model({ order_status: ['pending', 'shipped'], mood: ['ok'] });
        current.tables.people = {
            columns: [
                { name: 'id', type: 'INT', primary_key: true },
                { name: 'feeling', type: 'mood' },
            ],
        };
        const out = migrate(base, current, 'postgresql');
        expect(out.match(/CREATE TYPE "mood"/g)).toHaveLength(1);
        expect(out).toContain('"feeling" "mood"');
    });

    test('MySQL restates the columns of a changed enum', () => {
        const out = migrate(base, model({ order_status: ['pending', 'paid'] }), 'mysql');
        expect(out).toContain(
            "ALTER TABLE `orders` MODIFY COLUMN `status` ENUM('pending', 'paid') NOT NULL DEFAULT 'pending';"
        );
        expect(out).not.toContain('CREATE TYPE');
        expect(out).not.toContain('DROP TYPE');
    });

    test('SQLite and SQL Server flag CHECK constraints for review', () => {
        const current = model({ order_status: ['pending', 'paid'] }, [
            { name: 'next', type: 'order_status' },
        ]);
        const sqlite = migrate(base, current, 'sqlite');
        expect(sqlite).toContain(
            '-- Review: enum order_status values pending, shipped → pending, paid; update the CHECK constraint on orders.status'
        );
        // A new column gets its CHECK constraint with it
        expect(sqlite).toContain(
            `ALTER TABLE "orders" ADD COLUMN "next" TEXT CHECK ("next" IN ('pending', 'paid'));`
        );
        expect(migrate(base, current, 'sqlserver')).toContain(
            'update the CHECK constraint on orders.status'
        );
    });
});

describe('enum review fixes (#175)', () => {
    const model = (enums, statusType) => ({
        enums,
        tables: {
            orders: {
                columns: [
                    { name: 'id', type: 'INT', primary_key: true },
                    { name: 'status', type: statusType },
                ],
            },
        },
    });
    const enums = { order_status: ['pending', 'paid'] };
    const migrate = (oldData, newData, dialect) =>
        generateMigrationSQL(
            diffSchemas(oldData, newData),
            newData.tables,
            dialect,
            sql,
            newData.enums
        );

    test('PostgreSQL casts a column changed to or from an enum', () => {
        const toEnum = migrate(model(enums, 'TEXT'), model(enums, 'order_status'), 'postgresql');
        expect(toEnum).toContain(
            'ALTER TABLE "orders" ALTER COLUMN "status" TYPE "order_status" USING "status"::"order_status";'
        );
        const fromEnum = migrate(model(enums, 'order_status'), model(enums, 'TEXT'), 'postgresql');
        expect(fromEnum).toContain(
            'ALTER TABLE "orders" ALTER COLUMN "status" TYPE TEXT USING "status"::TEXT;'
        );
        // Other type changes keep the plain form
        expect(migrate(model(enums, 'TEXT'), model(enums, 'VARCHAR(10)'), 'postgresql')).toContain(
            'ALTER TABLE "orders" ALTER COLUMN "status" TYPE VARCHAR(10);'
        );
    });

    test('SQL Server adds the CHECK for a column changed to an enum', () => {
        const out = migrate(model(enums, 'TEXT'), model(enums, 'order_status'), 'sqlserver');
        expect(out).toContain('ALTER TABLE [orders] ALTER COLUMN [status] NVARCHAR(7) NULL;');
        expect(out).toContain(
            "ALTER TABLE [orders] ADD CHECK ([status] IN (N'pending', N'paid'));"
        );
    });

    test('SQL Server flags the old CHECK of a column changed from an enum, before altering it', () => {
        const out = migrate(model(enums, 'order_status'), model(enums, 'TEXT'), 'sqlserver');
        const review = out.indexOf(
            '-- Review: first drop the CHECK constraint that limits status to the values of enum order_status'
        );
        expect(review).toBeGreaterThan(-1);
        expect(review).toBeLessThan(out.indexOf('ALTER COLUMN [status]'));
        expect(out).not.toContain('ADD CHECK');
    });

    test('PostgreSQL does not drop a removed enum that columns still use', () => {
        const out = migrate(
            model({ ...enums, mood: ['ok'] }, 'mood'),
            model(enums, 'mood'),
            'postgresql'
        );
        expect(out).toContain(
            '-- Review: enum mood was removed but orders.status still use it; change their types before DROP TYPE "mood"'
        );
        expect(out).not.toContain('DROP TYPE "mood";');
    });
});
