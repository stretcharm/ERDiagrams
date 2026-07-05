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
