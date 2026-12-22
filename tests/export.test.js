// Tests for SQL export generation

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

import { ExportManager, fitImageScale } from '../js/export.js';
import { diagramRenderer } from '../js/diagram-renderer.js';
import { downloadFile } from '../js/utils.js';
import { SQLParser } from '../js/sql-parser.js';

describe('ExportManager.generateSQL', () => {
    const exportManager = new ExportManager();

    test('does not emit ON DELETE/UPDATE clauses when the FK has no metadata', () => {
        const tables = {
            users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
            orders: {
                columns: [
                    { name: 'id', type: 'INTEGER', primary_key: true },
                    {
                        name: 'user_id',
                        type: 'INTEGER',
                        foreign_key: { table: 'users', column: 'id' },
                    },
                ],
            },
        };

        const sql = exportManager.generateSQL(tables, 'postgresql');
        expect(sql).not.toContain('ON DELETE');
        expect(sql).not.toContain('ON UPDATE');
        expect(sql).not.toContain('CASCADE');
    });

    test('round-trips ON DELETE SET NULL through SQL import -> YAML -> SQL export', () => {
        const ddl = `
            CREATE TABLE users (
                id INT PRIMARY KEY
            );
            CREATE TABLE orders (
                id INT PRIMARY KEY,
                user_id INT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE RESTRICT
            );
        `;
        const { tables } = new SQLParser().parse(ddl);

        const sql = exportManager.generateSQL(tables, 'postgresql');
        expect(sql).toContain('ON DELETE SET NULL');
        expect(sql).toContain('ON UPDATE RESTRICT');
        expect(sql).not.toContain('CASCADE');
    });
});

describe('ExportManager.generateSQL escaping', () => {
    const exportManager = new ExportManager();

    test('multi-line description stays inside the SQL comment', () => {
        const tables = {
            users: {
                description: 'Users table\nDROP TABLE x;\r\nDELETE FROM y;',
                columns: [{ name: 'id', type: 'INTEGER' }],
            },
        };
        const sql = exportManager.generateSQL(tables, 'postgresql');
        const lines = sql.split(/\r?\n/);
        ['DROP TABLE x;', 'DELETE FROM y;'].forEach(stmt => {
            expect(lines).not.toContain(stmt);
            expect(lines).toContain(`-- ${stmt}`);
        });
    });

    test.each([
        ['postgresql', '"we""ird"', 'we"ird'],
        ['sqlite', '"we""ird"', 'we"ird'],
        ['mysql', '`we``ird`', 'we`ird'],
    ])('escapes quote characters in identifiers (%s)', (dialect, quoted, name) => {
        const tables = { [name]: { columns: [{ name, type: 'INTEGER' }] } };
        const sql = exportManager.generateSQL(tables, dialect);
        expect(sql).toContain(`CREATE TABLE ${quoted} (`);
        expect(sql).toContain(`  ${quoted} INTEGER`);
    });

    test('sanitises and quotes generated constraint and index names', () => {
        const tables = {
            users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
            'order items': {
                columns: [
                    {
                        name: 'user-id',
                        type: 'INTEGER',
                        foreign_key: { table: 'users', column: 'id' },
                    },
                ],
            },
        };
        const sql = exportManager.generateSQL(tables, 'postgresql');
        expect(sql).toMatch(/ADD CONSTRAINT "fk_order_items_user_id_[0-9a-f]{8}"/);
        expect(sql).toMatch(/CREATE INDEX "idx_order_items_user_id_[0-9a-f]{8}" ON/);
    });

    test('long generated names are capped and stay distinct', () => {
        const a = exportManager.generateName('fk', 'a'.repeat(80), 'x');
        const b = exportManager.generateName('fk', 'a'.repeat(80), 'y');
        expect(a.length).toBeLessThanOrEqual(63);
        expect(a).not.toBe(b);
    });
});

describe('ExportManager.generateSQL dialect handling', () => {
    const exportManager = new ExportManager();

    const mysqlTables = {
        users: {
            columns: [
                { name: 'id', type: 'INT(11) UNSIGNED', primary_key: true, auto_increment: true },
                { name: 'active', type: 'TINYINT(1)' },
                { name: 'created_at', type: 'DATETIME' },
                { name: 'bio', type: 'LONGTEXT' },
                { name: 'role', type: "ENUM('a','b')" },
                { name: 'name', type: 'VARCHAR(255)' },
            ],
        },
        profiles: {
            columns: [
                { name: 'id', type: 'INTEGER', primary_key: true },
                {
                    name: 'user_id',
                    type: 'INTEGER',
                    foreign_key: { table: 'users', column: 'id', cardinality: 'one-to-one' },
                },
            ],
        },
    };

    test('PostgreSQL output has no MySQL-only types', () => {
        const sql = exportManager.generateSQL(mysqlTables, 'postgresql');
        expect(sql).not.toMatch(/DATETIME|TINYINT|UNSIGNED|LONGTEXT|ENUM|AUTO_INCREMENT|INT\(/i);
        expect(sql).toContain('"active" BOOLEAN');
        expect(sql).toContain('"created_at" TIMESTAMP');
        expect(sql).toContain('"bio" TEXT');
        expect(sql).toContain('"name" VARCHAR(255)');
        expect(sql).toContain('"id" INTEGER GENERATED ALWAYS AS IDENTITY NOT NULL');
    });

    test('MySQL output keeps types unchanged', () => {
        const sql = exportManager.generateSQL(mysqlTables, 'mysql');
        expect(sql).toContain('`created_at` DATETIME');
        expect(sql).toContain('INT(11) UNSIGNED');
    });

    test('one-to-one FK gets UNIQUE; many-to-one does not', () => {
        const sql = exportManager.generateSQL(mysqlTables, 'postgresql');
        expect(sql).toContain('"user_id" INTEGER UNIQUE');

        const tables = {
            users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
            orders: {
                columns: [
                    {
                        name: 'user_id',
                        type: 'INTEGER',
                        foreign_key: { table: 'users', column: 'id', cardinality: 'many-to-one' },
                    },
                ],
            },
        };
        expect(exportManager.generateSQL(tables, 'postgresql')).not.toContain('UNIQUE');
    });

    test('one-to-one FK that is the sole PK does not get UNIQUE', () => {
        const tables = {
            users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
            profiles: {
                columns: [
                    {
                        name: 'user_id',
                        type: 'INTEGER',
                        primary_key: true,
                        foreign_key: { table: 'users', column: 'id', cardinality: 'one-to-one' },
                    },
                ],
            },
        };
        expect(exportManager.generateSQL(tables, 'postgresql')).not.toContain('UNIQUE');
    });

    test('many-to-many FK emits a warning comment', () => {
        const tables = {
            a: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
            b: {
                columns: [
                    {
                        name: 'a_id',
                        type: 'INTEGER',
                        foreign_key: { table: 'a', column: 'id', cardinality: 'many-to-many' },
                    },
                ],
            },
        };
        expect(exportManager.generateSQL(tables, 'postgresql')).toContain('-- WARNING: b.a_id');
    });

    test('SQLite output has inline FKs, inline AUTOINCREMENT PK and no ALTER TABLE', () => {
        const sql = exportManager.generateSQL(mysqlTables, 'sqlite');
        expect(sql).not.toContain('ALTER TABLE');
        expect(sql).not.toContain('ADD CONSTRAINT');
        expect(sql).toContain('"id" INTEGER PRIMARY KEY AUTOINCREMENT');
        expect(sql.match(/PRIMARY KEY/g)).toHaveLength(2); // users inline + profiles table-level
        expect(sql).toMatch(/CONSTRAINT "fk_profiles_user_id" *\n *FOREIGN KEY \("user_id"\)/);
    });

    test('SQLite DDL executes in node:sqlite', () => {
        const sqlite =
            globalThis.process.getBuiltinModule &&
            globalThis.process.getBuiltinModule('node:sqlite');
        if (!sqlite) return; // node:sqlite unavailable
        const db = new sqlite.DatabaseSync(':memory:');
        db.exec(exportManager.generateSQL(mysqlTables, 'sqlite'));
        db.close();
    });
});

describe('share links', () => {
    const exportManager = new ExportManager();
    const yaml =
        'tables:\n  users:\n    columns:\n      - name: id\n        type: INTEGER\n        primary_key: true\n  café:\n    description: "ünïcode ✓"\n';

    beforeAll(() => {
        // jsdom does not expose the Node web-stream globals
        const web = globalThis.process.getBuiltinModule('node:stream/web');
        globalThis.CompressionStream = globalThis.CompressionStream || web.CompressionStream;
        globalThis.DecompressionStream = globalThis.DecompressionStream || web.DecompressionStream;
        globalThis.TextEncoder =
            globalThis.TextEncoder || globalThis.process.getBuiltinModule('node:util').TextEncoder;
        globalThis.TextDecoder =
            globalThis.TextDecoder || globalThis.process.getBuiltinModule('node:util').TextDecoder;
    });

    afterEach(() => {
        window.history.replaceState(null, '', '/');
    });

    test('puts data in the fragment, never the query string', async () => {
        const url = new URL(await exportManager.generateShareableURL(yaml));
        expect(url.hash.startsWith('#data=')).toBe(true);
        expect(url.search).toBe('');
        expect(url.hash).toMatch(/^#data=[A-Za-z0-9_-]+$/);
    });

    test('round-trips YAML through generate -> load', async () => {
        const url = new URL(await exportManager.generateShareableURL(yaml));
        window.history.replaceState(null, '', url.pathname + url.hash);
        expect(await exportManager.loadFromShareableURL()).toBe(yaml);
    });

    test('still reads legacy ?data= links', async () => {
        const legacy = btoa(encodeURIComponent('tables:\n  a: {}\n'));
        window.history.replaceState(null, '', '/?data=' + legacy);
        expect(await exportManager.loadFromShareableURL()).toBe('tables:\n  a: {}\n');
    });

    test('returns null when there is no data', async () => {
        expect(await exportManager.loadFromShareableURL()).toBeNull();
    });
});

describe('exportAsSVG', () => {
    const ns = 'http://www.w3.org/2000/svg';
    let exported;

    beforeEach(() => {
        document.body.style.setProperty('--group-border', '#4a9eff');
        document.body.innerHTML = `
            <div id="canvas">
                <div class="table-group" id="g1" style="border-color: var(--group-border)"></div>
            </div>
            <svg id="svg"></svg>`;
        const svg = document.getElementById('svg');
        svg.innerHTML = `
            <defs>
                <marker id="one"><line x1="0" y1="0" x2="0" y2="10"/><line x1="5" y1="0" x2="5" y2="10"/></marker>
                <marker id="arrow"><path d="M0,0 L7,2.5 L0,5 z"/></marker>
            </defs>
            <path d="M10,10 L100,100" marker-start="url(#one)" marker-end="url(#arrow)"/>`;
        diagramRenderer.getElementCanvasRect = () => ({ x: 10, y: 10, width: 100, height: 50 });
        downloadFile.mockClear();
        const em = new ExportManager();
        em.init(document.getElementById('canvas'), svg);
        console.warn(
            em.exportAsSVG(),
            downloadFile.mock.calls[0] && downloadFile.mock.calls[0][0],
            require('../js/utils.js').showToast.mock.calls
        );
        // HTML parser: jsdom serialises a duplicate xmlns that the XML parser rejects
        const holder = document.createElement('div');
        holder.innerHTML = downloadFile.mock.calls[0][0].replace(/^<\?xml[^>]*>/, '');
        exported = holder.querySelector('svg');
    });

    test('markers stay in <defs>; no marker glyphs at the top level', () => {
        const root = exported;
        expect(root.querySelectorAll('defs > marker')).toHaveLength(2);
        const topLevel = Array.from(root.children).map(el => el.tagName.toLowerCase());
        expect(topLevel).not.toContain('line');
        const connector = root.querySelector(':scope > path');
        expect(connector.getAttribute('marker-start')).toBe('url(#one)');
        expect(connector.getAttribute('marker-end')).toBe('url(#arrow)');
    });

    test('group without explicit colour gets a concrete stroke', () => {
        const rect = exported.querySelector('g rect');
        const stroke = rect.getAttribute('stroke');
        expect(stroke).toBeTruthy();
        expect(stroke).not.toContain('var(');
    });
});

describe('ExportManager.generateSQL SQL Server', () => {
    const exportManager = new ExportManager();
    const tables = {
        'we]ird': {
            description: 'Odd table',
            columns: [
                { name: 'id', type: 'INTEGER', primary_key: true, auto_increment: true },
                { name: 'flag', type: 'BOOLEAN' },
                { name: 'name', type: 'VARCHAR(100)' },
                { name: 'bio', type: 'TEXT' },
                { name: 'created', type: 'TIMESTAMP' },
                { name: 'uid', type: 'UUID' },
            ],
        },
        child: {
            columns: [
                { name: 'id', type: 'INTEGER', primary_key: true },
                {
                    name: 'parent_id',
                    type: 'INTEGER',
                    foreign_key: { table: 'we]ird', column: 'id', on_delete: 'CASCADE' },
                },
            ],
        },
    };

    test('uses bracketed identifiers, escaping ]', () => {
        const sql = exportManager.generateSQL(tables, 'sqlserver');
        expect(sql).toContain('CREATE TABLE [we]]ird] (');
        expect(sql).toContain('REFERENCES [we]]ird] ([id])');
    });

    test('maps types and identity columns', () => {
        const sql = exportManager.generateSQL(tables, 'sqlserver');
        expect(sql).toContain('[id] INT IDENTITY(1,1) NOT NULL');
        expect(sql).toContain('[flag] BIT');
        expect(sql).toContain('[name] NVARCHAR(100)');
        expect(sql).toContain('[bio] NVARCHAR(MAX)');
        expect(sql).toContain('[created] DATETIME2');
        expect(sql).toContain('[uid] UNIQUEIDENTIFIER');
    });

    test('emits FKs as ALTER TABLE with GO separators', () => {
        const sql = exportManager.generateSQL(tables, 'sqlserver');
        expect(sql).toContain('ALTER TABLE [child]\n  ADD CONSTRAINT');
        expect(sql).toContain('ON DELETE CASCADE');
        expect(sql.split('\n')).toContain('GO');
    });
});

describe('ExportManager.generateSQL description comments', () => {
    const exportManager = new ExportManager();
    const tables = {
        users: {
            description: "It's a\nDROP TABLE x;",
            columns: [{ name: 'id', type: 'INTEGER', description: "User's id\\\nSELECT 1;" }],
        },
    };

    test('PostgreSQL uses COMMENT ON with escaped single-line literals', () => {
        const sql = exportManager.generateSQL(tables, 'postgresql');
        expect(sql).toContain(`COMMENT ON TABLE "users" IS 'It''s a DROP TABLE x;';`);
        expect(sql).toContain(`COMMENT ON COLUMN "users"."id" IS 'User''s id\\ SELECT 1;';`);
        expect(sql.split('\n')).not.toContain('SELECT 1;');
    });

    test('MySQL uses inline COMMENT and table COMMENT=, escaping backslashes', () => {
        const sql = exportManager.generateSQL(tables, 'mysql');
        expect(sql).toContain(`\`id\` INTEGER COMMENT 'User''s id\\\\ SELECT 1;'`);
        expect(sql).toContain(`COMMENT='It''s a DROP TABLE x;'`);
    });

    test('SQL Server uses sp_addextendedproperty with N literals', () => {
        const sql = exportManager.generateSQL(tables, 'sqlserver');
        expect(sql).toContain(
            `EXEC sp_addextendedproperty @name = N'MS_Description', @value = N'It''s a DROP TABLE x;', @level0type = N'SCHEMA', @level0name = N'dbo', @level1type = N'TABLE', @level1name = N'users';`
        );
        expect(sql).toContain(`@level2type = N'COLUMN', @level2name = N'id';`);
    });

    test('SQLite uses -- comments for every line of column descriptions', () => {
        const sql = exportManager.generateSQL(tables, 'sqlite');
        const lines = sql.split('\n');
        expect(lines).toContain("  -- User's id\\");
        expect(lines).toContain('  -- SELECT 1;');
        expect(lines).not.toContain('SELECT 1;');
        expect(sql).not.toContain('COMMENT');
    });
});

describe('ExportManager.generateSQL NOT NULL and DEFAULT (#172)', () => {
    const exportManager = new ExportManager();
    const tables = {
        t: {
            columns: [
                { name: 'id', type: 'INTEGER', primary_key: true },
                { name: 'name', type: 'VARCHAR(50)', not_null: true },
                { name: 'status', type: 'VARCHAR(20)', default: 'active' },
                { name: 'quote', type: 'TEXT', default: "it's" },
                { name: 'count', type: 'INTEGER', not_null: true, default: '0' },
                { name: 'code', type: 'VARCHAR(5)', default: '0' },
                { name: 'created', type: 'TIMESTAMP', default: 'CURRENT_TIMESTAMP' },
                { name: 'token', type: 'VARCHAR(10)', default: 'lower(name)' },
                { name: 'flag', type: 'BOOLEAN', default: true },
                { name: 'note', type: 'TEXT', default: 'NULL' },
                { name: 'blank', type: 'TEXT', default: '' },
                { name: 'phrase', type: 'VARCHAR(20)', default: 'Pending (new)' },
                { name: 'two', type: 'VARCHAR(20)', default: 'f(a) and g(b)' },
                { name: 'uid', type: 'VARCHAR(36)', default: 'gen_random_uuid()' },
                { name: 'uid2', type: 'VARCHAR(36)', default: 'uuid()' },
            ],
        },
    };

    test.each(['postgresql', 'mysql', 'sqlite', 'sqlserver'])('%s emits NOT NULL', dialect => {
        const sql = exportManager.generateSQL(tables, dialect);
        expect(sql).toMatch(/name\S* \S+ NOT NULL,/);
        expect(sql).toMatch(/count\S* \S+ NOT NULL DEFAULT 0,/);
        expect(sql).not.toMatch(/status\S* \S+ NOT NULL/);
    });

    test('quotes string literals and passes expressions through', () => {
        const sql = exportManager.generateSQL(tables, 'postgresql');
        expect(sql).toContain(`"status" VARCHAR(20) DEFAULT 'active',`);
        expect(sql).toContain(`"quote" TEXT DEFAULT 'it''s',`);
        expect(sql).toContain(`"code" VARCHAR(5) DEFAULT '0',`);
        expect(sql).toContain('"created" TIMESTAMP DEFAULT CURRENT_TIMESTAMP,');
        expect(sql).toContain('"token" VARCHAR(10) DEFAULT lower(name),');
        expect(sql).toContain('"flag" BOOLEAN DEFAULT true,');
        expect(sql).toContain('"note" TEXT DEFAULT NULL,');
        expect(sql).toContain(`"blank" TEXT DEFAULT ''`);
    });

    test.each(['postgresql', 'mysql', 'sqlite', 'sqlserver'])(
        '%s quotes text that only looks like a call and keeps real calls',
        dialect => {
            const sql = exportManager.generateSQL(tables, dialect);
            const n = dialect === 'sqlserver' ? "N'" : "'";
            // SQLite wraps expression defaults in parentheses
            const call = text => (dialect === 'sqlite' ? `(${text})` : text);
            expect(sql).toContain(`DEFAULT ${n}Pending (new)',`);
            expect(sql).toContain(`DEFAULT ${n}f(a) and g(b)',`);
            expect(sql).toContain(`DEFAULT ${call('gen_random_uuid()')},`);
            expect(sql).toContain(`DEFAULT ${call('uuid()')},`);
            expect(sql).toContain(`DEFAULT ${call('lower(name)')},`);
        }
    );

    test('uses dialect string literals and SQL Server bit values', () => {
        const mssql = exportManager.generateSQL(tables, 'sqlserver');
        expect(mssql).toContain("[status] NVARCHAR(20) DEFAULT N'active',");
        expect(mssql).toContain('[flag] BIT DEFAULT 1,');
        expect(exportManager.generateSQL(tables, 'mysql')).toContain(
            "`status` VARCHAR(20) DEFAULT 'active',"
        );
    });

    test('does not repeat NOT NULL on primary keys or add DEFAULT to the SQLite autoincrement key', () => {
        const sql = exportManager.generateSQL(
            {
                t: {
                    columns: [
                        {
                            name: 'id',
                            type: 'INTEGER',
                            primary_key: true,
                            auto_increment: true,
                            not_null: true,
                        },
                    ],
                },
            },
            'sqlite'
        );
        expect(sql).toContain('"id" INTEGER PRIMARY KEY AUTOINCREMENT\n');
        expect(exportManager.generateSQL(tables, 'postgresql')).toContain('"id" INTEGER NOT NULL,');
    });

    test('round-trips NOT NULL and DEFAULT through SQL import -> SQL export', () => {
        const ddl = `
            CREATE TABLE accounts (
                id INT PRIMARY KEY,
                email VARCHAR(255) NOT NULL,
                status VARCHAR(20) NOT NULL DEFAULT 'it''s on',
                level INT DEFAULT 0,
                code VARCHAR(5) DEFAULT '0',
                phrase VARCHAR(20) DEFAULT 'Pending (new)',
                created TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                token TEXT DEFAULT 'x'::text
            );
        `;
        const parsed = new SQLParser().parse(ddl);
        expect(parsed.tables.accounts.columns.find(c => c.name === 'status').default).toBe(
            "it's on"
        );

        const sql = exportManager.generateSQL(parsed.tables, 'postgresql');
        expect(sql).toContain('"email" VARCHAR(255) NOT NULL,');
        expect(sql).toContain(`"status" VARCHAR(20) NOT NULL DEFAULT 'it''s on',`);
        expect(sql).toContain('"level" INTEGER DEFAULT 0,');
        expect(sql).toContain(`"code" VARCHAR(5) DEFAULT '0',`);
        expect(sql).toContain(`"phrase" VARCHAR(20) DEFAULT 'Pending (new)',`);
        expect(sql).toContain('"created" TIMESTAMP DEFAULT CURRENT_TIMESTAMP,');
        expect(sql).toContain(`"token" TEXT DEFAULT 'x'::text`);

        // Importing the export again gives the same constraints and defaults
        const again = new SQLParser().parse(sql);
        const constraints = result =>
            result.tables.accounts.columns
                .filter(c => !c.primary_key)
                .map(({ name, not_null, default: value }) => ({ name, not_null, default: value }));
        expect(constraints(again)).toEqual(constraints(parsed));
    });

    test('SQLite DDL with NOT NULL and DEFAULT executes in node:sqlite', () => {
        const sqlite =
            globalThis.process.getBuiltinModule &&
            globalThis.process.getBuiltinModule('node:sqlite');
        if (!sqlite) return; // node:sqlite unavailable
        // Drop the defaults SQLite has no equivalent for (a column reference, PostgreSQL /
        // MySQL functions); add a SQLite function default
        const unsupported = ['token', 'uid', 'uid2'];
        const columns = tables.t.columns.filter(c => !unsupported.includes(c.name));
        columns.push({ name: 'stamp', type: 'TEXT', default: "datetime('now')" });
        const db = new sqlite.DatabaseSync(':memory:');
        db.exec(exportManager.generateSQL({ t: { columns } }, 'sqlite'));
        db.exec('INSERT INTO "t" ("id", "name") VALUES (1, \'n\')');
        expect(db.prepare('SELECT "status", "count", "stamp" FROM "t"').get()).toEqual(
            expect.objectContaining({ status: 'active', count: 0, stamp: expect.any(String) })
        );
        db.close();
    });
});

describe('ExportManager.generateSQL composite keys (#173)', () => {
    const exportManager = new ExportManager();
    const tables = {
        order_lines: {
            columns: [
                { name: 'order_id', type: 'INTEGER', primary_key: true },
                { name: 'line_no', type: 'INTEGER', primary_key: true },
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
                    references: { table: 'order_lines', columns: ['order_id', 'line_no'] },
                    cardinality: 'many-to-one',
                    on_delete: 'CASCADE',
                },
            ],
        },
    };

    test('emits a composite PRIMARY KEY', () => {
        const sql = exportManager.generateSQL(tables, 'postgresql');
        expect(sql).toContain('PRIMARY KEY ("order_id", "line_no")');
    });

    test('emits one composite FOREIGN KEY constraint and index', () => {
        const sql = exportManager.generateSQL(tables, 'postgresql');
        expect(sql.match(/FOREIGN KEY/g)).toHaveLength(1);
        expect(sql).toContain(
            'ALTER TABLE "shipments"\n  ADD CONSTRAINT "fk_shipments_order_id_line_no"\n' +
                '  FOREIGN KEY ("order_id", "line_no")\n' +
                '  REFERENCES "order_lines" ("order_id", "line_no")\n' +
                '  ON DELETE CASCADE;'
        );
        expect(sql).toContain(
            'CREATE INDEX "idx_shipments_order_id_line_no" ON "shipments" ("order_id", "line_no");'
        );
    });

    test('one-to-one composite FK gets a composite UNIQUE unless it is the primary key', () => {
        const oneToOne = JSON.parse(JSON.stringify(tables));
        oneToOne.shipments.foreign_keys[0].cardinality = 'one-to-one';
        expect(exportManager.generateSQL(oneToOne, 'postgresql')).toContain(
            'UNIQUE ("order_id", "line_no")'
        );

        const asPk = JSON.parse(JSON.stringify(oneToOne));
        asPk.shipments.columns = asPk.shipments.columns
            .filter(c => c.name !== 'id')
            .map(c => ({ ...c, primary_key: true }));
        expect(exportManager.generateSQL(asPk, 'postgresql')).not.toContain('UNIQUE');
    });

    test('SQLite puts the composite FK inline and enforces it in node:sqlite', () => {
        const sql = exportManager.generateSQL(tables, 'sqlite');
        expect(sql).not.toContain('ALTER TABLE');
        expect(sql).toMatch(
            /FOREIGN KEY \("order_id", "line_no"\)\n *REFERENCES "order_lines" \("order_id", "line_no"\)/
        );

        const sqlite =
            globalThis.process.getBuiltinModule &&
            globalThis.process.getBuiltinModule('node:sqlite');
        if (!sqlite) return; // node:sqlite unavailable
        const db = new sqlite.DatabaseSync(':memory:');
        db.exec('PRAGMA foreign_keys = ON;');
        db.exec(sql);
        db.exec('INSERT INTO order_lines VALUES (1, 1);');
        db.exec('INSERT INTO shipments VALUES (1, 1, 1);');
        expect(() => db.exec('INSERT INTO shipments VALUES (2, 1, 2);')).toThrow(/FOREIGN KEY/);
        db.close();
    });

    test('round-trips a composite FK through SQL import -> SQL export', () => {
        const ddl = exportManager.generateSQL(tables, 'mysql');
        const { tables: imported, errors } = new SQLParser().parse(ddl);
        expect(errors).toEqual([]);
        expect(imported.shipments.foreign_keys).toEqual([
            {
                columns: ['order_id', 'line_no'],
                references: { table: 'order_lines', columns: ['order_id', 'line_no'] },
                cardinality: 'many-to-one',
                on_delete: 'CASCADE',
            },
        ]);
        expect(imported.order_lines.columns.filter(c => c.primary_key)).toHaveLength(2);
    });
});

describe('SQL export - indexes (#174)', () => {
    const exportManager = new ExportManager();
    const tables = {
        users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
        person: {
            columns: [
                { name: 'id', type: 'INTEGER', primary_key: true },
                { name: 'first_name', type: 'TEXT' },
                { name: 'last_name', type: 'TEXT' },
                { name: 'user_id', type: 'INTEGER', foreign_key: { table: 'users', column: 'id' } },
            ],
            indexes: [
                { columns: ['last_name', 'first_name'], name: 'ix_person_name' },
                { columns: ['first_name', 'last_name'], unique: true },
                { columns: ['user_id', 'last_name'] },
            ],
        },
    };

    test('emits CREATE [UNIQUE] INDEX with the given or a generated name', () => {
        const sql = exportManager.generateSQL(tables, 'postgresql');
        expect(sql).toContain(
            '-- Indexes\n\n' +
                'CREATE INDEX "ix_person_name" ON "person" ("last_name", "first_name");\n' +
                'CREATE UNIQUE INDEX "uq_person_first_name_last_name" ON "person" ("first_name", "last_name");\n' +
                'CREATE INDEX "idx_person_user_id_last_name" ON "person" ("user_id", "last_name");'
        );
        expect(exportManager.generateSQL(tables, 'mysql')).toContain(
            'CREATE INDEX `ix_person_name` ON `person` (`last_name`, `first_name`);'
        );
    });

    test('skips the FK index when an index already starts with the FK columns', () => {
        const sql = exportManager.generateSQL(tables, 'postgresql');
        expect(sql).not.toContain('"idx_person_user_id"');

        const uncovered = JSON.parse(JSON.stringify(tables));
        uncovered.person.indexes.pop();
        expect(exportManager.generateSQL(uncovered, 'postgresql')).toContain(
            'CREATE INDEX "idx_person_user_id" ON "person" ("user_id");'
        );
    });

    test('runs in node:sqlite and enforces a unique index', () => {
        const sqlite =
            globalThis.process.getBuiltinModule &&
            globalThis.process.getBuiltinModule('node:sqlite');
        if (!sqlite) return; // node:sqlite unavailable
        const db = new sqlite.DatabaseSync(':memory:');
        db.exec(exportManager.generateSQL(tables, 'sqlite'));
        db.exec("INSERT INTO person (id, first_name, last_name) VALUES (1, 'a', 'b');");
        expect(() =>
            db.exec("INSERT INTO person (id, first_name, last_name) VALUES (2, 'a', 'b');")
        ).toThrow(/UNIQUE/);
        db.close();
    });

    test('round-trips indexes through SQL export -> SQL import', () => {
        const { tables: imported, errors } = new SQLParser().parse(
            exportManager.generateSQL(tables, 'mysql')
        );
        expect(errors).toEqual([]);
        expect(imported.person.indexes).toEqual([
            { columns: ['last_name', 'first_name'], name: 'ix_person_name' },
            {
                columns: ['first_name', 'last_name'],
                unique: true,
                name: 'uq_person_first_name_last_name',
            },
            { columns: ['user_id', 'last_name'], name: 'idx_person_user_id_last_name' },
        ]);
    });
});

describe('SQL export - enum types (#175)', () => {
    const exportManager = new ExportManager();
    const enums = { order_status: ['pending', "it's paid"] };
    const tables = {
        orders: {
            columns: [
                { name: 'id', type: 'INT', primary_key: true },
                { name: 'status', type: 'order_status', not_null: true, default: 'pending' },
            ],
        },
    };

    test('PostgreSQL creates the type before the tables and uses it', () => {
        const sql = exportManager.generateSQL(tables, 'postgresql', enums);
        expect(sql).toContain(`CREATE TYPE "order_status" AS ENUM ('pending', 'it''s paid');`);
        expect(sql.indexOf('CREATE TYPE')).toBeLessThan(sql.indexOf('CREATE TABLE'));
        expect(sql).toContain(`"status" "order_status" NOT NULL DEFAULT 'pending'`);
        expect(
            exportManager.generateSQL(tables, 'postgresql', enums, { types: false })
        ).not.toContain('CREATE TYPE');
    });

    test('MySQL inlines ENUM(...) and creates no type', () => {
        const sql = exportManager.generateSQL(tables, 'mysql', enums);
        expect(sql).not.toContain('CREATE TYPE');
        expect(sql).toContain("`status` ENUM('pending', 'it''s paid') NOT NULL DEFAULT 'pending'");
    });

    test('SQL Server falls back to a sized string and a CHECK constraint', () => {
        const sql = exportManager.generateSQL(tables, 'sqlserver', enums);
        expect(sql).toContain(
            "[status] NVARCHAR(9) NOT NULL DEFAULT N'pending' CHECK ([status] IN (N'pending', N'it''s paid'))"
        );
    });

    test('SQLite falls back to TEXT with a CHECK constraint that node:sqlite enforces', () => {
        const sql = exportManager.generateSQL(tables, 'sqlite', enums);
        expect(sql).toContain(`"status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN`);

        const sqlite =
            globalThis.process.getBuiltinModule &&
            globalThis.process.getBuiltinModule('node:sqlite');
        if (!sqlite) return; // node:sqlite unavailable
        const db = new sqlite.DatabaseSync(':memory:');
        db.exec(sql);
        db.exec("INSERT INTO orders (id, status) VALUES (1, 'it''s paid');");
        db.exec('INSERT INTO orders (id) VALUES (2);');
        expect(() => db.exec("INSERT INTO orders VALUES (3, 'lost');")).toThrow(/CHECK/);
        db.close();
    });

    test('a type that names no enum is unchanged', () => {
        const sql = exportManager.generateSQL(tables, 'postgresql', {});
        expect(sql).toContain('"status" order_status NOT NULL');
        expect(sql).not.toContain('CHECK');
    });
});

describe('fitImageScale', () => {
    test('keeps the requested scale for ordinary diagrams', () => {
        expect(fitImageScale(3400, 2200, 2)).toBe(2);
    });

    test('lowers it to stay within the side and area limits', () => {
        const wide = fitImageScale(20000, 100, 4);
        expect(20000 * wide).toBeLessThanOrEqual(16384.001);
        const big = fitImageScale(12000, 6000, 4);
        expect(12000 * big * 6000 * big).toBeLessThanOrEqual(1e8 * 1.001);
        expect(big).toBeGreaterThan(1);
    });
});

describe('exportAsPNG', () => {
    let em;
    const fakeCanvas = blob => ({ toBlob: done => done(blob) });

    beforeEach(() => {
        document.body.innerHTML =
            '<div id="canvas" style="transform: scale(0.1)"><svg></svg><div class="table"></div></div>';
        document.body.style.setProperty('--connection-color', '#123456');
        diagramRenderer.getElementCanvasRect = () => ({ x: 6000, y: -20, width: 100, height: 50 });
        downloadFile.mockClear();
        em = new ExportManager();
        em.init(document.getElementById('canvas'), document.querySelector('svg'));
    });

    afterEach(() => {
        delete global.html2canvas;
        jest.restoreAllMocks();
    });

    test('captures the content area at the chosen scale and saves it', async () => {
        const blob = new Blob(['x']);
        global.html2canvas = jest.fn(() => Promise.resolve(fakeCanvas(blob)));
        expect(await em.exportAsPNG('a.png', { scale: 4, transparent: true })).toBe(true);
        expect(global.html2canvas.mock.calls[0][1]).toMatchObject({
            x: 5950,
            y: -70,
            width: 200,
            height: 150,
            scale: 4,
            backgroundColor: null,
        });
        expect(downloadFile).toHaveBeenCalledWith(blob, 'a.png', 'image/png');
    });

    test('drops zoom and pan and sizes the connector layer on the clone', () => {
        const clone = document.getElementById('canvas');
        const svg = clone.querySelector('svg');
        svg.innerHTML = '<path fill="var(--connection-color)"></path>';
        clone.insertAdjacentHTML('beforeend', '<div class="table-scroll-hint"></div>');
        em._prepareCloneForPNG(
            clone,
            { x: 5950, y: -70, width: 200, height: 150 },
            { connectionColor: '#123456', bgTable: 'rgb(1, 2, 3)' }
        );
        expect(clone.querySelector('.table-scroll-hint').style.background).toBe('rgb(1, 2, 3)');
        expect(clone.style.transform).toBe('none');
        expect(svg.getAttribute('viewBox')).toBe('5950 -70 200 150');
        expect(svg.style.left).toBe('5950px');
        expect(svg.querySelector('path').getAttribute('fill')).toBe('#123456');
    });

    test('reports failure when the browser cannot encode the image', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        global.html2canvas = jest.fn(() => Promise.resolve(fakeCanvas(null)));
        expect(await em.exportAsPNG()).toBe(false);
        expect(downloadFile).not.toHaveBeenCalled();
    });
});
