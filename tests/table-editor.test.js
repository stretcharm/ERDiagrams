// Tests for the table editor form: what it reads back, and what it refuses

import { TableEditor, columnChanges } from '../js/table-editor.js';

const tables = () => ({
    users: {
        description: 'People',
        columns: [
            { name: 'id', type: 'INT', primary_key: true, auto_increment: true },
            { name: 'email', type: 'TEXT', primary_key: false, default: 0, description: 'a\nb' },
            {
                name: 'boss_id',
                type: 'INT',
                foreign_key: { table: 'users', column: 'id', cardinality: 'odd', on_delete: 'X' },
            },
        ],
    },
    teams: {
        columns: [
            { name: 'code', type: 'INT' },
            { name: 'id', type: 'INT', primary_key: true },
        ],
    },
});

describe('TableEditor', () => {
    let editor;
    const row = name => editor.rows.find(r => r.name.value === name);

    beforeEach(() => {
        document.body.innerHTML = '<div id="root"></div>';
        editor = new TableEditor(document.getElementById('root'));
        editor.open({ tableName: 'users', tables: tables() });
    });

    test('reports no changes when nothing was touched, even for odd values', () => {
        const result = editor.read();
        expect(result.columns.map(c => c.changes)).toEqual([{}, {}, {}]);
        expect(result).toMatchObject({ name: 'users', description: 'People', removed: [] });
    });

    test('reads changed, cleared and new attributes', () => {
        row('id').auto_increment.checked = false;
        row('email').type.value = 'VARCHAR(50)';
        row('email').not_null.checked = true;
        row('email').description.value = '';
        const added = editor.addRow();
        added.name.value = 'team_id';
        added.type.value = 'INT';
        added.fkTable.value = 'teams';
        added.fkTable.dispatchEvent(new Event('change'));

        const { columns } = editor.read();
        expect(columns[0].changes).toEqual({ auto_increment: null });
        expect(columns[1].changes).toEqual({
            type: 'VARCHAR(50)',
            not_null: true,
            description: null,
        });
        // Picking a table picks its primary key
        expect(columns[3]).toEqual({
            source: null,
            name: 'team_id',
            changes: {
                type: 'INT',
                foreign_key: { table: 'teams', column: 'id', cardinality: 'many-to-one' },
            },
        });
    });

    test('removes a foreign key', () => {
        row('boss_id').fkTable.value = '';
        row('boss_id').fkTable.dispatchEvent(new Event('change'));
        expect(row('boss_id').fkOptions.hidden).toBe(true);
        expect(editor.read().columns[2].changes).toEqual({ foreign_key: null });
    });

    test('moves, removes and renames columns', () => {
        editor.moveRow(row('email'), -1);
        editor.moveRow(row('email'), -1); // already first
        editor.removeRow(row('id'));
        row('email').name.value = 'mail';
        const result = editor.read();
        expect(result.columns.map(c => [c.source, c.name])).toEqual([
            ['email', 'mail'],
            ['boss_id', 'boss_id'],
        ]);
        expect(result.removed).toEqual(['id']);
    });

    test('a new self-reference follows a column renamed in the same edit', () => {
        row('id').name.value = 'key';
        const email = row('email');
        email.fkTable.value = 'users';
        email.fkTable.dispatchEvent(new Event('change'));
        expect(editor.read().columns[1].changes.foreign_key.column).toBe('key');
    });

    test.each([
        ['a blank table name', e => (e.nameInput.value = ' '), 'Enter a table name.'],
        ['a taken table name', e => (e.nameInput.value = 'teams'), 'already exists'],
        ['a blank column name', e => (e.rows[1].name.value = ''), 'Enter a column name.'],
        ['a repeated column name', e => (e.rows[1].name.value = 'id'), 'Two columns'],
        ['a missing type', e => (e.rows[1].type.value = ''), 'Enter a type for email.'],
        ['no columns', e => [...e.rows].forEach(r => e.removeRow(r)), 'needs a column'],
    ])('refuses %s and keeps the input', (_label, change, message) => {
        change(editor);
        expect(editor.read()).toBeNull();
        expect(editor.error.textContent).toContain(message);
    });

    test('starts a new table with an id column', () => {
        editor.open({ tableName: null, tables: tables() });
        editor.nameInput.value = 'logs';
        expect(editor.read()).toEqual({
            name: 'logs',
            description: '',
            columns: [
                { source: null, name: 'id', changes: { type: 'INTEGER', primary_key: true } },
            ],
            removed: [],
        });
    });
});

test('columnChanges marks removed attributes with null', () => {
    expect(
        columnChanges({ name: 'a', type: 'INT', unique: true }, { name: 'b', type: 'INT' })
    ).toEqual({
        unique: null,
    });
});
