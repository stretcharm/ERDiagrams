// Form for editing a table's name, description and columns. It only collects and checks input:
// app.js opens it in a dialog and writes the result to the YAML.

export const CARDINALITIES = ['many-to-one', 'one-to-one', 'one-to-many', 'many-to-many'];
const REFERENTIAL_ACTIONS = ['CASCADE', 'SET NULL', 'SET DEFAULT', 'RESTRICT', 'NO ACTION'];
const COMMON_TYPES = [
    'INTEGER',
    'BIGINT',
    'VARCHAR(255)',
    'TEXT',
    'BOOLEAN',
    'DECIMAL(10,2)',
    'DATE',
    'TIMESTAMP',
    'UUID',
    'JSON',
];
const FLAGS = [
    ['primary_key', 'PK', 'Primary key'],
    ['not_null', 'Not null', 'NOT NULL'],
    ['unique', 'Unique', 'Unique'],
    ['auto_increment', 'Auto', 'Auto-increment'],
];

/**
 * Create an element. `on*` properties add listeners, `aria-*` ones set attributes.
 */
function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([key, value]) => {
        if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
        else if (key.startsWith('aria-') || key === 'list') node.setAttribute(key, value);
        else node[key] = value;
    });
    node.append(...children);
    return node;
}

const labelled = (text, control, className = '') =>
    el('label', { className: `table-editor-field ${className}` }, el('span', {}, text), control);

/**
 * Fill a select; a current value that isn't an option is added, so opening the form never
 * changes it.
 */
function fillSelect(select, options, current) {
    select.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
    if (current && !options.some(([value]) => value === current)) {
        select.add(new Option(current, current));
    }
    select.value = current || '';
}

/**
 * The attributes that differ between two readings of a column, with null for removed ones.
 * @param {Object} before - Attributes (see readColumn)
 * @param {Object} after
 * @returns {Object}
 */
export function columnChanges(before, after) {
    const changes = {};
    new Set([...Object.keys(before), ...Object.keys(after)]).forEach(key => {
        if (key === 'name') return;
        if (JSON.stringify(before[key]) === JSON.stringify(after[key])) return;
        changes[key] = after[key] ?? null;
    });
    return changes;
}

export class TableEditor {
    /**
     * @param {HTMLElement} root - Element the form is built in
     */
    constructor(root) {
        this.root = root;
        this.rows = [];
    }

    /**
     * Show a table, or a blank one.
     * @param {Object} options
     * @param {string|null} options.tableName - Table to edit, or null for a new one
     * @param {Object} options.tables - All tables of the schema
     * @param {string[]} [options.enumNames] - Enum types to suggest
     */
    open({ tableName, tables, enumNames = [] }) {
        this.tableName = tableName;
        this.tables = tables;
        const table = tableName === null ? null : tables[tableName];
        this.oldNames = table ? table.columns.map(c => c.name) : [];

        this.nameInput = el('input', { type: 'text', value: tableName || '' });
        this.descriptionInput = el('input', { type: 'text', value: table?.description || '' });
        this.oldDescription = this.descriptionInput.value;
        this.error = el('p', { className: 'table-editor-error', 'aria-live': 'assertive' });
        this.list = el('ol', { className: 'table-editor-columns' });
        this.root.replaceChildren(
            el(
                'div',
                { className: 'table-editor-table' },
                labelled('Table name', this.nameInput),
                labelled('Description', this.descriptionInput, 'grow')
            ),
            el('h4', {}, 'Columns'),
            this.list,
            el(
                'button',
                {
                    type: 'button',
                    className: 'btn btn-small btn-secondary',
                    onclick: () => this.addRow().name.focus(),
                },
                '+ Add column'
            ),
            el(
                'datalist',
                { id: 'columnTypeOptions' },
                ...[...enumNames, ...COMMON_TYPES].map(type => new Option(type, type))
            ),
            this.error
        );

        this.rows = [];
        if (table) table.columns.forEach(column => this.addRow(column, column.name));
        else this.addRow({ name: 'id', type: 'INTEGER', primary_key: true });
    }

    /**
     * Add a column to the end of the form.
     * @param {Object} [column] - Attributes to start with
     * @param {string|null} [source] - The column's current name; null if it is new
     * @returns {Object} The row's controls
     */
    addRow(column = {}, source = null) {
        const text = key => el('input', { type: 'text', value: column[key] ?? '' });
        const row = {
            source,
            name: text('name'),
            type: el('input', {
                type: 'text',
                value: column.type || '',
                list: 'columnTypeOptions',
            }),
            default: text('default'),
            description: text('description'),
        };
        FLAGS.forEach(([key]) => {
            row[key] = el('input', { type: 'checkbox', checked: column[key] === true });
        });

        const fk = column.foreign_key || {};
        row.fkTable = el('select', { onchange: () => this.onFkTableChange(row) });
        row.fkColumn = el('select');
        row.cardinality = el('select');
        row.on_delete = el('select');
        row.on_update = el('select');
        fillSelect(
            row.fkTable,
            [['', 'None'], ...Object.keys(this.tables).map(name => [name, name])],
            fk.table
        );
        this.fillFkColumns(row, fk.column);
        fillSelect(
            row.cardinality,
            [['', 'Not set'], ...CARDINALITIES.map(c => [c, c])],
            fk.cardinality
        );
        const actions = [['', 'Not set'], ...REFERENTIAL_ACTIONS.map(a => [a, a])];
        fillSelect(row.on_delete, actions, fk.on_delete);
        fillSelect(row.on_update, actions, fk.on_update);

        const button = (label, title, onclick) =>
            el(
                'button',
                {
                    type: 'button',
                    className: 'btn btn-small btn-secondary',
                    title,
                    'aria-label': title,
                    onclick,
                },
                label
            );
        row.fkOptions = el(
            'div',
            { className: 'table-editor-line' },
            labelled('Column', row.fkColumn),
            labelled('Cardinality', row.cardinality),
            labelled('On delete', row.on_delete),
            labelled('On update', row.on_update)
        );
        row.upButton = button('↑', 'Move column up', () => this.moveRow(row, -1));
        row.downButton = button('↓', 'Move column down', () => this.moveRow(row, 1));
        row.element = el(
            'li',
            {},
            el(
                'div',
                { className: 'table-editor-line' },
                labelled('Name', row.name, 'grow'),
                labelled('Type', row.type, 'grow'),
                ...FLAGS.map(([key, label, title]) =>
                    el('label', { className: 'table-editor-flag', title }, row[key], label)
                ),
                el(
                    'div',
                    { className: 'table-editor-buttons' },
                    row.upButton,
                    row.downButton,
                    button('✕', 'Remove column', () => this.removeRow(row))
                )
            ),
            el(
                'div',
                { className: 'table-editor-line' },
                labelled('Default', row.default),
                labelled('Description', row.description, 'grow'),
                labelled('Foreign key to', row.fkTable)
            ),
            row.fkOptions
        );
        row.fkOptions.hidden = !row.fkTable.value;
        // Compared with the form's reading, not the column: a text box may show a value differently
        row.before = source === null ? {} : this.readColumn(row);
        this.rows.push(row);
        this.list.append(row.element);
        return row;
    }

    removeRow(row) {
        const index = this.rows.indexOf(row);
        this.rows.splice(index, 1);
        row.element.remove();
        const next = this.rows[Math.min(index, this.rows.length - 1)];
        (next?.name || this.nameInput).focus();
    }

    moveRow(row, by) {
        const from = this.rows.indexOf(row);
        const to = from + by;
        if (to < 0 || to >= this.rows.length) return;
        this.rows.splice(from, 1);
        this.rows.splice(to, 0, row);
        this.list.replaceChildren(...this.rows.map(r => r.element));
        (by < 0 ? row.upButton : row.downButton).focus();
    }

    fillFkColumns(row, current) {
        const columns = this.tables[row.fkTable.value]?.columns || [];
        fillSelect(
            row.fkColumn,
            columns.map(c => [c.name, c.name]),
            current
        );
    }

    onFkTableChange(row) {
        const columns = this.tables[row.fkTable.value]?.columns || [];
        this.fillFkColumns(row, (columns.find(c => c.primary_key) || columns[0])?.name);
        if (!row.cardinality.value) row.cardinality.value = 'many-to-one';
        row.fkOptions.hidden = !row.fkTable.value;
    }

    /**
     * A row's attributes, leaving out empty ones.
     */
    readColumn(row) {
        const column = { name: row.name.value.trim(), type: row.type.value.trim() };
        FLAGS.forEach(([key]) => {
            if (row[key].checked) column[key] = true;
        });
        ['default', 'description'].forEach(key => {
            const value = row[key].value.trim();
            if (value) column[key] = value;
        });
        if (row.fkTable.value) {
            column.foreign_key = { table: row.fkTable.value, column: row.fkColumn.value };
            ['cardinality', 'on_delete', 'on_update'].forEach(key => {
                if (row[key].value) column.foreign_key[key] = row[key].value;
            });
        }
        return column;
    }

    /**
     * Show a problem and move to the control it is about.
     */
    showError(message, control = null) {
        this.error.textContent = message;
        control?.focus();
    }

    /**
     * Check the form and read it.
     * @returns {{name: string, description: string, columns: Array<{source: string|null,
     *     name: string, changes: Object}>, removed: string[]}|null} null if something is wrong (it
     *     is shown in the form)
     */
    read() {
        this.showError('');
        const name = this.nameInput.value.trim();
        if (!name) return this.showError('Enter a table name.', this.nameInput) ?? null;
        if (name !== this.tableName && Object.prototype.hasOwnProperty.call(this.tables, name)) {
            return this.showError(`A table named ${name} already exists.`, this.nameInput) ?? null;
        }
        if (this.rows.length === 0) return this.showError('A table needs a column.') ?? null;

        const seen = new Set();
        const renamed = new Map();
        for (const row of this.rows) {
            const columnName = row.name.value.trim();
            if (!columnName) return this.showError('Enter a column name.', row.name) ?? null;
            if (seen.has(columnName)) {
                return this.showError(`Two columns are named ${columnName}.`, row.name) ?? null;
            }
            if (!row.type.value.trim()) {
                return this.showError(`Enter a type for ${columnName}.`, row.type) ?? null;
            }
            seen.add(columnName);
            if (row.source !== null) renamed.set(row.source, columnName);
        }

        const columns = this.rows.map(row => {
            const after = this.readColumn(row);
            const changes = columnChanges(row.before, after);
            // The form lists this table's own columns under their old names
            const fk = changes.foreign_key;
            if (fk && fk.table === this.tableName && renamed.has(fk.column)) {
                fk.column = renamed.get(fk.column);
            }
            return { source: row.source, name: after.name, changes };
        });
        return {
            name,
            description: this.descriptionInput.value.trim(),
            columns,
            removed: this.oldNames.filter(n => !renamed.has(n)),
        };
    }
}
