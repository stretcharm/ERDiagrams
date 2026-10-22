// Schema diff: compare a base ("old") schema with the current ("new") one and
// draft the ALTER statements between them. Pure functions with no DOM
// dependencies; the SQL helpers (quoting, type mapping) are passed in.
//
// Tables and columns are matched by exact name, so a rename shows up as a
// removal plus an addition. (Case-insensitive matching would be a possible
// improvement for schemas that round-trip through case-folding databases.)

import { tableForeignKeys, tableIndexes } from './utils.js?v=20261021-174';

// Column properties compared, in the order changes are reported
const COLUMN_PROPERTIES = ['type', 'not_null', 'primary_key', 'unique', 'default', 'foreign_key'];

/**
 * Compare types case-insensitively, ignoring whitespace differences
 * ("varchar( 255 )" equals "VARCHAR(255)").
 * @param {*} type
 * @returns {string}
 */
function normalizeType(type) {
    return String(type ?? '')
        .trim()
        .replace(/\s+/g, ' ')
        .replace(/\s*([(),])\s*/g, '$1')
        .toUpperCase();
}

const normalizeAction = action =>
    action ? String(action).trim().replace(/\s+/g, ' ').toUpperCase() : null;

/**
 * Comparable value of one column property. A primary key counts as NOT NULL,
 * since SQL import omits not_null for primary keys.
 * @param {Object} column
 * @param {string} property
 * @returns {*}
 */
function propertyValue(column, property) {
    switch (property) {
        case 'type':
            return normalizeType(column.type);
        case 'not_null':
            return !!(column.not_null || column.primary_key);
        case 'primary_key':
        case 'unique':
            return !!column[property];
        case 'default':
            return column.default === undefined || column.default === null
                ? null
                : String(column.default);
        case 'foreign_key': {
            const fk = column.foreign_key;
            if (!fk?.table) return null;
            return {
                table: fk.table,
                column: fk.column ?? null,
                cardinality: fk.cardinality ?? null,
                on_delete: normalizeAction(fk.on_delete),
                on_update: normalizeAction(fk.on_update),
            };
        }
        default:
            return column[property];
    }
}

const columnMap = table =>
    new Map((table?.columns || []).filter(c => c?.name).map(c => [c.name, c]));

/**
 * Comparable values of a table's table-level (composite) foreign keys. Per-column
 * foreign_key mappings are compared as column properties instead.
 * @param {Object} table
 * @returns {Object[]} { columns, table, refColumns, cardinality, on_delete, on_update }
 */
const compositeForeignKeys = table =>
    tableForeignKeys(table)
        .filter(fk => fk.tableLevel && fk.refTable)
        .map(fk => ({
            columns: fk.columns,
            table: fk.refTable,
            refColumns: fk.refColumns,
            cardinality: fk.cardinality ?? null,
            on_delete: normalizeAction(fk.on_delete),
            on_update: normalizeAction(fk.on_update),
        }));

/**
 * Comparable values of a table's `indexes` entries.
 * @param {Object} table
 * @returns {Object[]} { columns, unique, name }
 */
const indexValues = table =>
    tableIndexes(table).map(ix => ({
        columns: ix.columns,
        unique: ix.unique === true,
        name: ix.name ?? null,
    }));

/**
 * Entries of `list` with no equal entry in `other`.
 * @param {Object[]} list
 * @param {Object[]} other
 * @returns {Object[]}
 */
const missingFrom = (list, other) => {
    const keys = new Set(other.map(item => JSON.stringify(item)));
    return list.filter(item => !keys.has(JSON.stringify(item)));
};

/**
 * Diff two schemas. Each argument is a parsed model ({ tables }) or a bare
 * tables mapping.
 * @param {Object} oldData - Base ("old") schema
 * @param {Object} newData - Current ("new") schema
 * @returns {{addedTables: string[], removedTables: string[], changedTables: Object[]}}
 *     changedTables entries are { name, addedColumns, removedColumns, changedColumns,
 *     addedForeignKeys, removedForeignKeys, addedIndexes, removedIndexes, description,
 *     definitions }: changedColumns holds { name, changes: [{ property, from, to }] }, the
 *     foreign key lists hold table-level (composite) FKs and the index lists `indexes`
 *     entries (a changed one is removed and added), description is { from, to } or null,
 *     and definitions is the old and new table data { from, to }
 */
export function diffSchemas(oldData, newData) {
    const oldTables = oldData?.tables || oldData || {};
    const newTables = newData?.tables || newData || {};
    const result = { addedTables: [], removedTables: [], changedTables: [] };

    Object.keys(oldTables).forEach(name => {
        if (!Object.hasOwn(newTables, name)) result.removedTables.push(name);
    });

    Object.entries(newTables).forEach(([name, newTable]) => {
        if (!Object.hasOwn(oldTables, name)) {
            result.addedTables.push(name);
            return;
        }
        const oldColumns = columnMap(oldTables[name]);
        const newColumns = columnMap(newTable);
        const oldFks = compositeForeignKeys(oldTables[name]);
        const newFks = compositeForeignKeys(newTable);
        const oldIndexes = indexValues(oldTables[name]);
        const newIndexes = indexValues(newTable);
        const entry = {
            name,
            addedColumns: [...newColumns.keys()].filter(c => !oldColumns.has(c)),
            removedColumns: [...oldColumns.keys()].filter(c => !newColumns.has(c)),
            changedColumns: [],
            addedForeignKeys: missingFrom(newFks, oldFks),
            removedForeignKeys: missingFrom(oldFks, newFks),
            addedIndexes: missingFrom(newIndexes, oldIndexes),
            removedIndexes: missingFrom(oldIndexes, newIndexes),
            description: null,
            definitions: { from: oldTables[name], to: newTable },
        };

        newColumns.forEach((newColumn, columnName) => {
            const oldColumn = oldColumns.get(columnName);
            if (!oldColumn) return;
            const changes = [];
            COLUMN_PROPERTIES.forEach(property => {
                const from = propertyValue(oldColumn, property);
                const to = propertyValue(newColumn, property);
                if (JSON.stringify(from) === JSON.stringify(to)) return;
                // Report types as written rather than normalised
                changes.push(
                    property === 'type'
                        ? { property, from: oldColumn.type ?? null, to: newColumn.type ?? null }
                        : { property, from, to }
                );
            });
            if (changes.length > 0) entry.changedColumns.push({ name: columnName, changes });
        });

        const oldDescription = oldTables[name]?.description || null;
        const newDescription = newTable?.description || null;
        if (oldDescription !== newDescription) {
            entry.description = { from: oldDescription, to: newDescription };
        }

        if (
            entry.addedColumns.length ||
            entry.removedColumns.length ||
            entry.changedColumns.length ||
            entry.addedForeignKeys.length ||
            entry.removedForeignKeys.length ||
            entry.addedIndexes.length ||
            entry.removedIndexes.length ||
            entry.description
        ) {
            result.changedTables.push(entry);
        }
    });

    return result;
}

/**
 * Whether a diff found any difference at all.
 * @param {Object} diff - diffSchemas result
 * @returns {boolean}
 */
export function hasChanges(diff) {
    return !!(
        diff &&
        (diff.addedTables.length || diff.removedTables.length || diff.changedTables.length)
    );
}

/**
 * Diagram highlight marks for a diff: which current tables and columns are
 * added or changed. Removed tables and columns are not on the diagram.
 * @param {Object} diff - diffSchemas result
 * @returns {{tables: Object<string, string>, columns: Object<string, Object<string, string>>}}
 */
export function diffMarks(diff) {
    const marks = { tables: {}, columns: {} };
    diff.addedTables.forEach(name => {
        marks.tables[name] = 'added';
    });
    diff.changedTables.forEach(table => {
        marks.tables[table.name] = 'changed';
        const columns = {};
        table.addedColumns.forEach(name => {
            columns[name] = 'added';
        });
        table.changedColumns.forEach(({ name }) => {
            columns[name] = 'changed';
        });
        marks.columns[table.name] = columns;
    });
    return marks;
}

const fkLabel = fk => {
    if (!fk) return '(none)';
    const extras = [
        fk.cardinality,
        fk.on_delete && `ON DELETE ${fk.on_delete}`,
        fk.on_update && `ON UPDATE ${fk.on_update}`,
    ].filter(Boolean);
    return `${fk.table}.${fk.column}${extras.length ? ` (${extras.join(', ')})` : ''}`;
};

/**
 * Human-readable description of a table-level (composite) foreign key from a diff's
 * addedForeignKeys / removedForeignKeys, e.g. "(a, b) → parent (x, y) (many-to-one)".
 * @param {Object} fk
 * @returns {string}
 */
export function describeForeignKey(fk) {
    const extras = [
        fk.cardinality,
        fk.on_delete && `ON DELETE ${fk.on_delete}`,
        fk.on_update && `ON UPDATE ${fk.on_update}`,
    ].filter(Boolean);
    const target = `${fk.table} (${fk.refColumns.join(', ')})`;
    return `(${fk.columns.join(', ')}) → ${target}${extras.length ? ` (${extras.join(', ')})` : ''}`;
}

/**
 * Human-readable description of an index from a diff's addedIndexes / removedIndexes,
 * e.g. "ix_name (last_name, first_name) unique".
 * @param {Object} ix
 * @returns {string}
 */
export function describeIndex(ix) {
    return `${ix.name ? `${ix.name} ` : ''}(${ix.columns.join(', ')})${ix.unique ? ' unique' : ''}`;
}

/**
 * Human-readable description of one column change.
 * @param {{property: string, from: *, to: *}} change
 * @returns {string}
 */
export function describeChange({ property, from, to }) {
    switch (property) {
        case 'type':
            return `type ${from ?? '(none)'} → ${to ?? '(none)'}`;
        case 'not_null':
            return to ? 'nullable → NOT NULL' : 'NOT NULL → nullable';
        case 'primary_key':
            return to ? 'became primary key' : 'no longer primary key';
        case 'unique':
            return to ? 'became unique' : 'no longer unique';
        case 'default':
            return `default ${from ?? '(none)'} → ${to ?? '(none)'}`;
        case 'foreign_key':
            return `FK ${fkLabel(from)} → ${fkLabel(to)}`;
        default:
            return `${property} changed`;
    }
}

/**
 * Guess the format of a pasted or picked schema, by file extension first and
 * then by content (the same rules as dropping a file on the page).
 * @param {string} text
 * @param {string} [fileName]
 * @returns {'yaml'|'sql'|'mermaid'|'dbml'}
 */
export function detectSchemaFormat(text, fileName = '') {
    const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
    if (ext === 'mmd' || ext === 'mermaid') return 'mermaid';
    if (ext === 'dbml') return 'dbml';
    if (ext === 'sql') return 'sql';
    if (ext === 'yml' || ext === 'yaml') return 'yaml';

    const trimmed = String(text).trim();
    if (/^\s*erDiagram\b/m.test(trimmed)) return 'mermaid';
    if (/^\s*Table\s+\S+(\s+as\s+\w+)?\s*(\[.*\])?\s*\{/im.test(trimmed)) return 'dbml';
    if (/^\s*CREATE\s+TABLE/im.test(trimmed) || /^\s*ALTER\s+TABLE/im.test(trimmed)) {
        return 'sql';
    }
    return 'yaml';
}

/**
 * Draft migration SQL from the base schema to the current one. It is a starting
 * point to review, not a ready-to-run script: constraint names follow the SQL
 * export's naming and may not match the real database.
 * @param {Object} diff - diffSchemas result
 * @param {Object} newTables - The current model's tables mapping
 * @param {string} dialect - postgresql | mysql | sqlite | sqlserver
 * @param {Object} sql - SQL helpers (exportManager): quoteIdentifier, mapType,
 *     generateSQL, foreignKeyClause, generateName, tableIndexSet, createIndexStatement
 * @returns {string}
 */
export function generateMigrationSQL(diff, newTables, dialect, sql) {
    const q = id => sql.quoteIdentifier(id, dialect);
    const lines = [
        `-- Migration from the base schema to the current diagram (${dialect})`,
        '-- Starting point only: review before running it against a real database.',
        '',
    ];

    if (!hasChanges(diff)) {
        lines.push('-- No changes.');
        return lines.join('\n');
    }

    if (diff.addedTables.length > 0) {
        const subset = {};
        diff.addedTables.forEach(name => {
            subset[name] = newTables[name];
        });
        lines.push('-- New tables');
        lines.push(
            ...sql
                .generateSQL(subset, dialect)
                .split('\n')
                .filter(line => !/^-- Generated (SQL Schema|on:)/.test(line))
        );
        lines.push('');
    }

    diff.changedTables.forEach(table => {
        const t = q(table.name);
        const columns = columnMap(newTables[table.name]);
        const columnType = name => sql.mapType(columns.get(name)?.type, dialect);
        const hasDefault = column => column.default !== undefined && column.default !== null;
        const defaultSql = column => sql.sqlDefault(column.default, column.type, dialect);
        const fkEntry = (column, fk) => ({
            table: table.name,
            column,
            refTable: fk.table,
            refColumn: fk.column,
            onDelete: fk.on_delete,
            onUpdate: fk.on_update,
        });
        const addFk = (column, fk) => {
            if (dialect === 'sqlite') {
                lines.push(`-- SQLite: adding the FK on ${column} requires rebuilding the table`);
            } else {
                lines.push(
                    `ALTER TABLE ${t}\n  ADD ${sql.foreignKeyClause(fkEntry(column, fk), dialect)};`
                );
            }
        };

        lines.push(`-- Table ${table.name}`);
        if (table.description) lines.push('-- Description changed');

        // Composite FKs: drop removed ones before their columns go; add new ones at the end
        table.removedForeignKeys.forEach(fk => {
            const constraint = q(sql.generateName('fk', table.name, fk.columns.join('_')));
            if (dialect === 'sqlite') {
                lines.push(
                    `-- SQLite: dropping the FK on (${fk.columns.join(', ')}) requires rebuilding the table`
                );
            } else if (dialect === 'mysql') {
                lines.push(`ALTER TABLE ${t} DROP FOREIGN KEY ${constraint};`);
            } else {
                lines.push(`ALTER TABLE ${t} DROP CONSTRAINT ${constraint};`);
            }
        });

        // Indexes as the SQL export creates them (its FK indexes included), old against new.
        // New indexes are created before old ones are dropped, so a foreign key always keeps
        // an index (MySQL requires one). Those not on added columns go before the columns
        // are dropped, along with drops of indexes on removed columns; the rest at the end.
        const oldIndexes = sql.tableIndexSet(table.name, table.definitions.from);
        const newIndexes = sql.tableIndexSet(table.name, table.definitions.to);
        const droppedIndexes = missingFrom(oldIndexes, newIndexes);
        const createdIndexes = missingFrom(newIndexes, oldIndexes);
        const handled = new Set();
        const dropIndex = ix => {
            handled.add(ix);
            const on = dialect === 'mysql' || dialect === 'sqlserver' ? ` ON ${t}` : '';
            lines.push(`DROP INDEX ${q(ix.name)}${on};`);
        };
        // A new index reusing a dropped one's name replaces it: in one statement on MySQL
        const createIndex = ix => {
            const old = droppedIndexes.find(d => d.name === ix.name && !handled.has(d));
            if (old && dialect === 'mysql') {
                handled.add(old);
                const columnList = ix.columns.map(q).join(', ');
                lines.push(
                    `ALTER TABLE ${t} DROP INDEX ${q(old.name)}, ADD ${ix.unique ? 'UNIQUE ' : ''}INDEX ${q(ix.name)} (${columnList});`
                );
                return;
            }
            if (old) dropIndex(old);
            lines.push(sql.createIndexStatement(table.name, ix, dialect));
        };
        const onAddedColumn = ix => ix.columns.some(c => table.addedColumns.includes(c));
        createdIndexes.filter(ix => !onAddedColumn(ix)).forEach(createIndex);
        droppedIndexes
            .filter(ix => !handled.has(ix))
            .filter(ix => ix.columns.some(c => table.removedColumns.includes(c)))
            .forEach(dropIndex);

        table.removedColumns.forEach(name => {
            lines.push(`ALTER TABLE ${t} DROP COLUMN ${q(name)};`);
        });

        table.addedColumns.forEach(name => {
            const column = columns.get(name);
            let def = `${q(name)} ${columnType(name)}`;
            if (column.not_null || column.primary_key) def += ' NOT NULL';
            if (hasDefault(column)) def += ` DEFAULT ${defaultSql(column)}`;
            if (column.unique) def += ' UNIQUE';
            lines.push(`ALTER TABLE ${t} ADD${dialect === 'sqlserver' ? '' : ' COLUMN'} ${def};`);
            if (column.primary_key) lines.push(`-- Review: ${name} is part of the primary key`);
            const fk = propertyValue(column, 'foreign_key');
            if (fk) addFk(name, fk);
        });

        table.changedColumns.forEach(({ name, changes }) => {
            const c = q(name);
            const byProperty = Object.fromEntries(changes.map(ch => [ch.property, ch]));
            const column = columns.get(name);
            const notNull = propertyValue(column, 'not_null');
            const modified = byProperty.type || byProperty.not_null;
            // MODIFY COLUMN restates the whole definition, so it carries the default too
            const defaultInModify = dialect === 'mysql' && modified;
            const defaultStatement =
                dialect === 'postgresql' || dialect === 'mysql'
                    ? `ALTER TABLE ${t} ALTER COLUMN ${c} ${hasDefault(column) ? `SET DEFAULT ${defaultSql(column)}` : 'DROP DEFAULT'};`
                    : null;

            if (modified) {
                if (dialect === 'postgresql') {
                    if (byProperty.type) {
                        lines.push(`ALTER TABLE ${t} ALTER COLUMN ${c} TYPE ${columnType(name)};`);
                    }
                    if (byProperty.not_null) {
                        lines.push(
                            `ALTER TABLE ${t} ALTER COLUMN ${c} ${notNull ? 'SET' : 'DROP'} NOT NULL;`
                        );
                    }
                } else if (dialect === 'mysql') {
                    lines.push(
                        `ALTER TABLE ${t} MODIFY COLUMN ${c} ${columnType(name)}${notNull ? ' NOT NULL' : ' NULL'}${hasDefault(column) ? ` DEFAULT ${defaultSql(column)}` : ''};`
                    );
                } else if (dialect === 'sqlserver') {
                    lines.push(
                        `ALTER TABLE ${t} ALTER COLUMN ${c} ${columnType(name)}${notNull ? ' NOT NULL' : ' NULL'};`
                    );
                } else {
                    lines.push(
                        `-- SQLite: changing the type/nullability of ${name} requires rebuilding the table`
                    );
                }
            }

            if (byProperty.foreign_key) {
                const { from, to } = byProperty.foreign_key;
                if (from) {
                    const constraint = q(sql.generateName('fk', table.name, name));
                    if (dialect === 'sqlite') {
                        lines.push(
                            `-- SQLite: dropping the FK on ${name} requires rebuilding the table`
                        );
                    } else if (dialect === 'mysql') {
                        lines.push(`ALTER TABLE ${t} DROP FOREIGN KEY ${constraint};`);
                    } else {
                        lines.push(`ALTER TABLE ${t} DROP CONSTRAINT ${constraint};`);
                    }
                }
                if (to) addFk(name, to);
            }

            if (byProperty.default && defaultStatement && !defaultInModify) {
                lines.push(defaultStatement);
            }

            ['primary_key', 'unique', 'default']
                .filter(property => byProperty[property])
                .filter(property => property !== 'default' || !defaultStatement)
                .forEach(property => {
                    lines.push(`-- Review: ${name} ${describeChange(byProperty[property])}`);
                });
        });

        table.addedForeignKeys.forEach(fk => {
            if (dialect === 'sqlite') {
                lines.push(
                    `-- SQLite: adding the FK on (${fk.columns.join(', ')}) requires rebuilding the table`
                );
                return;
            }
            const entry = {
                table: table.name,
                columns: fk.columns,
                refTable: fk.table,
                refColumns: fk.refColumns,
                onDelete: fk.on_delete,
                onUpdate: fk.on_update,
            };
            lines.push(`ALTER TABLE ${t}\n  ADD ${sql.foreignKeyClause(entry, dialect)};`);
        });

        createdIndexes.filter(onAddedColumn).forEach(createIndex);
        droppedIndexes.filter(ix => !handled.has(ix)).forEach(dropIndex);
        lines.push('');
    });

    // Drop removed tables last, after the FKs above that may have referenced them
    if (diff.removedTables.length > 0) {
        lines.push('-- Removed tables');
        diff.removedTables.forEach(name => lines.push(`DROP TABLE ${q(name)};`));
        lines.push('');
    }

    return lines.join('\n').trimEnd() + '\n';
}
