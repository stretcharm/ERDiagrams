// Tests for SQL export generation

jest.mock('../js/utils.js', () => ({
    showToast: jest.fn(),
    downloadFile: jest.fn(),
}));

jest.mock('../js/diagram-renderer.js', () => ({
    diagramRenderer: {},
}));

import { ExportManager } from '../js/export.js';
import { SQLParser } from '../js/sql-parser.js';

describe('ExportManager.generateSQL', () => {
    const exportManager = new ExportManager();

    test('does not emit ON DELETE/UPDATE clauses when the FK has no metadata', () => {
        const tables = {
            users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
            orders: {
                columns: [
                    { name: 'id', type: 'INTEGER', primary_key: true },
                    { name: 'user_id', type: 'INTEGER', foreign_key: { table: 'users', column: 'id' } },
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
