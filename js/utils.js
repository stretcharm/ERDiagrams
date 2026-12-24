// Utility Functions for ER Diagram Viewer

/**
 * Debounce function to limit how often a function can fire
 * @param {Function} func - Function to debounce
 * @param {number} wait - Wait time in milliseconds
 * @returns {Function} Debounced function
 */
export function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

/**
 * Deep clone an object
 * @param {Object} obj - Object to clone
 * @returns {Object} Cloned object
 */
export function deepClone(obj) {
    if (obj === null || typeof obj !== 'object') return obj;
    if (obj instanceof Date) return new Date(obj.getTime());
    if (obj instanceof Array) return obj.map(item => deepClone(item));
    if (obj instanceof Map) {
        const clonedMap = new Map();
        obj.forEach((value, key) => clonedMap.set(key, deepClone(value)));
        return clonedMap;
    }
    if (obj instanceof Object) {
        const clonedObj = {};
        for (const key of Object.keys(obj)) {
            // defineProperty keeps an own "__proto__" key as data instead of setting the prototype
            Object.defineProperty(clonedObj, key, {
                value: deepClone(obj[key]),
                writable: true,
                enumerable: true,
                configurable: true,
            });
        }
        return clonedObj;
    }
}

/**
 * Whether two parsed YAML values hold the same data, whatever the order of mapping keys.
 * @param {*} a
 * @param {*} b
 * @returns {boolean}
 */
export function sameData(a, b) {
    const sortKeys = (_key, value) =>
        value !== null && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1)))
            : value;
    return JSON.stringify(a, sortKeys) === JSON.stringify(b, sortKeys);
}

/**
 * Validate YAML data structure
 * @param {Object} data - Parsed YAML data
 * @returns {Object} Validation result {valid: boolean, errors: Array}
 */
const VALID_CARDINALITIES = new Set(['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many']);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const isPositionsMap = value =>
    isPlainObject(value) &&
    Object.values(value).every(
        p => isPlainObject(p) && Number.isFinite(p.x) && Number.isFinite(p.y)
    );

const isNameList = value =>
    Array.isArray(value) && value.length > 0 && value.every(v => typeof v === 'string' && v !== '');

/**
 * Look up the table and column a foreign key points at.
 * @param {Object} tables - The model's tables map
 * @param {Object} fk - A foreign_key mapping ({ table, column })
 * @returns {{missing?: 'table'|'column', refColumn?: Object}} The referenced column, or what is missing
 */
function resolveFkTarget(tables, fk) {
    if (!Object.prototype.hasOwnProperty.call(tables, fk.table)) return { missing: 'table' };
    const refTable = tables[fk.table];
    const refCols = Array.isArray(refTable?.columns) ? refTable.columns : [];
    const refColumn = refCols.find(c => c?.name === fk.column);
    return refColumn ? { refColumn } : { missing: 'column' };
}

/**
 * Every foreign key of one table in a common shape: each column's `foreign_key`
 * mapping, then each entry of the table-level (composite) `foreign_keys` list.
 * Non-object entries, and table-level entries without a `columns` list or a
 * `references` mapping, are skipped; validateYAML reports those.
 * @param {Object} table - One table's data
 * @returns {Array<{columns: string[], refTable: string, refColumns: string[],
 *     cardinality?: string, on_delete?: string, on_update?: string, tableLevel: boolean}>}
 */
export function tableForeignKeys(table) {
    const fks = [];
    (Array.isArray(table?.columns) ? table.columns : []).forEach(column => {
        const fk = column?.foreign_key;
        if (!isPlainObject(fk)) return;
        fks.push({
            columns: [column.name],
            refTable: fk.table,
            refColumns: [fk.column],
            cardinality: fk.cardinality,
            on_delete: fk.on_delete,
            on_update: fk.on_update,
            tableLevel: false,
        });
    });
    (Array.isArray(table?.foreign_keys) ? table.foreign_keys : []).forEach(fk => {
        if (!isPlainObject(fk) || !Array.isArray(fk.columns) || !fk.columns.length) return;
        if (!isPlainObject(fk.references)) return;
        fks.push({
            columns: fk.columns,
            refTable: fk.references.table,
            refColumns: Array.isArray(fk.references.columns) ? fk.references.columns : [],
            cardinality: fk.cardinality,
            on_delete: fk.on_delete,
            on_update: fk.on_update,
            tableLevel: true,
        });
    });
    return fks;
}

/**
 * Check a table's table-level `foreign_keys` list.
 * @param {Object} tables - The model's tables map
 * @param {string} tableName - Table holding the list
 * @param {Object} table - The table's data
 * @param {string[]} errors - Collects errors
 * @param {string[]} warnings - Collects warnings
 */
function validateTableForeignKeys(tables, tableName, table, errors, warnings) {
    if (table.foreign_keys === undefined || table.foreign_keys === null) return;
    if (!Array.isArray(table.foreign_keys)) {
        errors.push(`"foreign_keys" in table "${tableName}" must be a list`);
        return;
    }
    const ownColumns = new Set(table.columns.filter(isPlainObject).map(c => c.name));

    table.foreign_keys.forEach((fk, index) => {
        const label = `Foreign key ${index + 1} in "foreign_keys" of table "${tableName}"`;
        const where = `foreign key ${index + 1} in "foreign_keys" of table "${tableName}"`;
        if (!isPlainObject(fk)) {
            errors.push(`${label} must be an object`);
            return;
        }
        if (!isNameList(fk.columns)) {
            errors.push(`${label} must have a non-empty "columns" list of column names`);
        } else {
            fk.columns
                .filter(name => !ownColumns.has(name))
                .forEach(name => {
                    errors.push(`${label} lists non-existent column "${name}"`);
                });
        }
        const ref = fk.references;
        if (!isPlainObject(ref)) {
            errors.push(`${label} is missing a "references" mapping with table and columns`);
        } else {
            if (!ref.table) {
                errors.push(`${label} is missing table reference`);
            } else if (!Object.prototype.hasOwnProperty.call(tables, ref.table)) {
                errors.push(`${label} references non-existent table "${ref.table}"`);
            } else if (isNameList(ref.columns)) {
                ref.columns
                    .filter(column => resolveFkTarget(tables, { table: ref.table, column }).missing)
                    .forEach(column => {
                        errors.push(
                            `${label} references non-existent column "${column}" on table "${ref.table}"`
                        );
                    });
            }
            if (!isNameList(ref.columns)) {
                errors.push(`${label} must have a non-empty "references.columns" list`);
            } else if (isNameList(fk.columns) && fk.columns.length !== ref.columns.length) {
                errors.push(
                    `${label} has ${fk.columns.length} column(s) but references ${ref.columns.length}`
                );
            }
        }
        if (fk.cardinality && !VALID_CARDINALITIES.has(fk.cardinality)) {
            warnings.push(
                `Invalid cardinality "${fk.cardinality}" in ${where} — expected one of: ${[...VALID_CARDINALITIES].join(', ')}`
            );
        }
    });
}

/**
 * A table's `indexes` entries that have a non-empty `columns` list; validateYAML
 * reports the others.
 * @param {Object} table - One table's data
 * @returns {Array<{columns: string[], unique?: boolean, name?: string}>}
 */
export function tableIndexes(table) {
    return (Array.isArray(table?.indexes) ? table.indexes : []).filter(
        ix => isPlainObject(ix) && Array.isArray(ix.columns) && ix.columns.length > 0
    );
}

/**
 * Check a table's `indexes` list: each entry names existing columns of the table, with an
 * optional boolean `unique` and string `name`.
 * @param {string} tableName - Table holding the list
 * @param {Object} table - The table's data
 * @param {string[]} errors - Collects errors
 */
function validateTableIndexes(tableName, table, errors) {
    if (table.indexes === undefined || table.indexes === null) return;
    if (!Array.isArray(table.indexes)) {
        errors.push(`"indexes" in table "${tableName}" must be a list`);
        return;
    }
    const ownColumns = new Set(table.columns.filter(isPlainObject).map(c => c.name));
    table.indexes.forEach((ix, index) => {
        const label = `Index ${index + 1} in "indexes" of table "${tableName}"`;
        if (!isPlainObject(ix)) {
            errors.push(`${label} must be an object`);
            return;
        }
        if (!isNameList(ix.columns)) {
            errors.push(`${label} must have a non-empty "columns" list of column names`);
        } else {
            ix.columns
                .filter(name => !ownColumns.has(name))
                .forEach(name => {
                    errors.push(`${label} lists non-existent column "${name}"`);
                });
        }
        if (ix.unique !== undefined && typeof ix.unique !== 'boolean') {
            errors.push(`${label} has a "unique" that is not true or false`);
        }
        if (ix.name !== undefined && (typeof ix.name !== 'string' || ix.name === '')) {
            errors.push(`${label} has a "name" that is not a non-empty string`);
        }
    });
}

/**
 * Warn about an index name used more than once: PostgreSQL and SQLite index names are
 * unique per schema, so SQL export for them would fail.
 * @param {Object} tables - The model's tables map
 * @param {string[]} warnings - Collects warnings
 */
function warnDuplicateIndexNames(tables, warnings) {
    const owners = new Map();
    Object.entries(tables).forEach(([tableName, table]) => {
        tableIndexes(table)
            .filter(ix => typeof ix.name === 'string' && ix.name !== '')
            .forEach(ix => owners.set(ix.name, [...(owners.get(ix.name) || []), tableName]));
    });
    owners.forEach((names, indexName) => {
        if (names.length > 1) {
            warnings.push(
                `Index name "${indexName}" is used more than once (${names.join(', ')}); PostgreSQL and SQLite need index names to be unique`
            );
        }
    });
}

const isValueList = value =>
    Array.isArray(value) && value.length > 0 && value.every(v => typeof v === 'string');

/**
 * Values of the enum a column type names: `enums` must define one by exactly that name.
 * @param {Object} enums - The model's `enums` mapping (may be undefined)
 * @param {string} type - A column type
 * @returns {string[]|null} The enum's values, or null if the type names no valid enum
 */
export function enumValues(enums, type) {
    if (!isPlainObject(enums) || typeof type !== 'string' || !Object.hasOwn(enums, type)) {
        return null;
    }
    return isValueList(enums[type]) ? enums[type] : null;
}

// Bare type names (no length, spaces or schema) that may name an enum
const BARE_TYPE = /^[A-Za-z_][A-Za-z0-9_]*$/;
// Built-in types whose names contain an underscore, so are not taken for enum references
const UNDERSCORE_TYPES = new Set([
    'sql_variant',
    'txid_snapshot',
    'pg_lsn',
    'pg_snapshot',
    'timestamp_ltz',
    'timestamp_ntz',
    'timestamp_tz',
    'binary_float',
    'binary_double',
]);
// Multi-word built-in types, which Mermaid export (and hand-written YAML) may join with "_"
const MULTI_WORD_TYPES = new Set([
    'double precision',
    'character varying',
    'char varying',
    'national character',
    'national character varying',
    'national char',
    'nchar varying',
    'bit varying',
    'binary varying',
    'timestamp with time zone',
    'timestamp without time zone',
    'timestamp with local time zone',
    'time with time zone',
    'time without time zone',
    'interval year to month',
    'interval day to second',
    'long raw',
    'long varchar',
]);

/**
 * Whether a bare type with an underscore is a built-in type rather than an enum reference:
 * a built-in name with an underscore, a multi-word type joined with "_"
 * (double_precision), or a type with MySQL's UNSIGNED / ZEROFILL (int_unsigned).
 * @param {string} type
 * @returns {boolean}
 */
function isBuiltInUnderscoreType(type) {
    const lower = type.toLowerCase();
    const spaced = lower.replace(/_+/g, ' ').trim();
    return (
        UNDERSCORE_TYPES.has(lower) ||
        MULTI_WORD_TYPES.has(spaced) ||
        /^\w+ ((un)?signed|zerofill)( zerofill)?$/.test(spaced)
    );
}

/**
 * Check the `enums` mapping (each a non-empty list of string values) and warn about column
 * types that look like a reference to an enum that isn't defined: one that differs from a
 * defined name only in case, or a bare name with an underscore (order_status) that is not
 * a built-in type (see isBuiltInUnderscoreType). A domain or alias type with an underscore
 * (phone_number) still warns: the YAML cannot tell it from an enum.
 * @param {Object} data - Parsed YAML data, with a valid `tables` mapping
 * @param {string[]} errors - Collects errors
 * @param {string[]} warnings - Collects warnings
 */
function validateEnums(data, errors, warnings) {
    const { enums } = data;
    if (enums !== undefined && enums !== null && !isPlainObject(enums)) {
        errors.push('"enums" must be a mapping of enum names to lists of values');
        return;
    }
    Object.entries(enums || {}).forEach(([name, values]) => {
        if (!isValueList(values)) {
            errors.push(
                `Enum "${name}" must be a non-empty list of string values (quote values such as 1 or true)`
            );
        }
    });
    const byLowerName = new Map(Object.keys(enums || {}).map(n => [n.toLowerCase(), n]));
    Object.entries(data.tables).forEach(([tableName, table]) => {
        (Array.isArray(table?.columns) ? table.columns : []).filter(isPlainObject).forEach(c => {
            const type = c.type;
            if (typeof type !== 'string' || !BARE_TYPE.test(type)) return;
            if (enums && Object.hasOwn(enums, type)) return;
            const label = `Column "${c.name}" in table "${tableName}" has type "${type}"`;
            const similar = byLowerName.get(type.toLowerCase());
            if (similar) {
                warnings.push(
                    `${label}; enum names are case-sensitive — did you mean "${similar}"?`
                );
            } else if (type.includes('_') && !isBuiltInUnderscoreType(type)) {
                warnings.push(`${label}, which looks like an enum that "enums" does not define`);
            }
        });
    });
}

export function validateYAML(data) {
    const errors = [];
    const warnings = [];

    if (!data) {
        errors.push('No data provided');
        return { valid: false, errors, warnings };
    }

    if (!isPlainObject(data.tables)) {
        errors.push('Missing or invalid "tables" property');
        return { valid: false, errors, warnings };
    }

    const tableNames = Object.keys(data.tables);
    if (tableNames.length === 0) {
        errors.push('No tables defined');
        return { valid: false, errors, warnings };
    }

    // Validate each table
    tableNames.forEach(tableName => {
        const table = data.tables[tableName];

        if (!isPlainObject(table)) {
            errors.push(`Table "${tableName}" must be an object with a columns array`);
            return;
        }

        if (!table.columns || !Array.isArray(table.columns)) {
            errors.push(`Table "${tableName}" is missing columns array`);
            return;
        }

        if (table.columns.length === 0) {
            errors.push(`Table "${tableName}" has no columns defined`);
            return;
        }

        // Duplicate column names
        const seenColumns = new Set();
        let pkCount = 0;

        table.columns.forEach((column, index) => {
            if (!isPlainObject(column)) {
                errors.push(`Column at index ${index} in table "${tableName}" must be an object`);
                return;
            }
            if (!column.name) {
                errors.push(`Column at index ${index} in table "${tableName}" is missing a name`);
            }
            if (!column.type) {
                errors.push(
                    `Column "${column.name || index}" in table "${tableName}" is missing a type`
                );
            }

            if (column.name) {
                if (seenColumns.has(column.name)) {
                    errors.push(`Duplicate column name "${column.name}" in table "${tableName}"`);
                } else {
                    seenColumns.add(column.name);
                }
            }

            if (column.primary_key) pkCount++;

            // Validate foreign key references
            if (column.foreign_key) {
                const fk = column.foreign_key;
                if (!isPlainObject(fk)) {
                    errors.push(
                        `Foreign key in column "${column.name}" of table "${tableName}" must be an object`
                    );
                    return;
                }
                if (!fk.table) {
                    errors.push(
                        `Foreign key in column "${column.name}" of table "${tableName}" is missing table reference`
                    );
                } else {
                    const target = resolveFkTarget(data.tables, fk);
                    if (target.missing === 'table') {
                        errors.push(
                            `Foreign key in column "${column.name}" of table "${tableName}" references non-existent table "${fk.table}"`
                        );
                    } else if (fk.column && target.missing === 'column') {
                        errors.push(
                            `Foreign key in column "${column.name}" of table "${tableName}" references non-existent column "${fk.column}" on table "${fk.table}"`
                        );
                    }
                }
                if (!fk.column) {
                    errors.push(
                        `Foreign key in column "${column.name}" of table "${tableName}" is missing column reference`
                    );
                }
                if (fk.cardinality && !VALID_CARDINALITIES.has(fk.cardinality)) {
                    warnings.push(
                        `Invalid cardinality "${fk.cardinality}" in column "${column.name}" of table "${tableName}" — expected one of: ${[...VALID_CARDINALITIES].join(', ')}`
                    );
                }
            }
        });

        // Several primary_key columns together form one composite primary key
        if (pkCount === 0) {
            warnings.push(`Table "${tableName}" has no primary key column`);
        }

        validateTableForeignKeys(data.tables, tableName, table, errors, warnings);
        validateTableIndexes(tableName, table, errors);
    });
    warnDuplicateIndexNames(data.tables, warnings);
    validateEnums(data, errors, warnings);

    if (data.description != null && typeof data.description !== 'string') {
        errors.push('"description" must be a string');
    }

    // Validate groups if they exist
    if (data.groups && !isPlainObject(data.groups)) {
        errors.push('"groups" must be an object');
    } else if (data.groups) {
        const tableToGroups = {};
        Object.keys(data.groups).forEach(groupKey => {
            const group = data.groups[groupKey];
            if (!isPlainObject(group)) {
                errors.push(`Group "${groupKey}" must be an object with a name and tables array`);
                return;
            }
            if (!group.name) {
                errors.push(`Group "${groupKey}" is missing a name`);
            }
            if (!group.tables || !Array.isArray(group.tables)) {
                errors.push(`Group "${groupKey}" is missing or has invalid tables array`);
            } else {
                group.tables.forEach(tableName => {
                    if (!tableNames.includes(tableName)) {
                        errors.push(
                            `Group "${groupKey}" references non-existent table "${tableName}"`
                        );
                    } else {
                        if (!tableToGroups[tableName]) tableToGroups[tableName] = [];
                        tableToGroups[tableName].push(groupKey);
                    }
                });
            }
        });

        // Warn on tables assigned to more than one group
        Object.entries(tableToGroups).forEach(([tableName, groups]) => {
            if (groups.length > 1) {
                warnings.push(
                    `Table "${tableName}" belongs to multiple groups: ${groups.join(', ')}`
                );
            }
        });
    }

    // Validate saved views if they exist
    if (data.views !== undefined && data.views !== null && !isPlainObject(data.views)) {
        errors.push('"views" must be an object');
    } else if (data.views) {
        Object.entries(data.views).forEach(([viewKey, view]) => {
            if (!isPlainObject(view)) {
                errors.push(`View "${viewKey}" must be an object with a tables array`);
                return;
            }
            if (view.name !== undefined && typeof view.name !== 'string') {
                errors.push(`View "${viewKey}" has a name that is not a string`);
            }
            if (
                !Array.isArray(view.tables) ||
                view.tables.length === 0 ||
                !view.tables.every(t => typeof t === 'string')
            ) {
                errors.push(`View "${viewKey}" must have a non-empty list of table names`);
            } else {
                view.tables.forEach(tableName => {
                    if (!tableNames.includes(tableName)) {
                        warnings.push(
                            `View "${viewKey}" references non-existent table "${tableName}"`
                        );
                    }
                });
            }
            if (view.positions !== undefined && !isPositionsMap(view.positions)) {
                errors.push(`View "${viewKey}" positions must map table names to {x, y}`);
            }
        });
    }

    // Validate saved table positions if they exist
    if (data.layout !== undefined && data.layout !== null) {
        if (!isPlainObject(data.layout)) {
            errors.push('"layout" must be an object');
        } else if (data.layout.positions !== undefined && !isPositionsMap(data.layout.positions)) {
            errors.push('"layout" positions must map table names to {x, y}');
        }
    }

    return {
        valid: errors.length === 0,
        errors,
        warnings,
    };
}

// Type aliases that count as the same type when comparing an FK column with the column
// it references. Anything not listed is compared by its lower-cased base name.
const TYPE_FAMILIES = {
    int: 'integer',
    int4: 'integer',
    integer: 'integer',
    serial: 'integer',
    serial4: 'integer',
    bigint: 'bigint',
    int8: 'bigint',
    bigserial: 'bigint',
    serial8: 'bigint',
    smallint: 'smallint',
    int2: 'smallint',
    smallserial: 'smallint',
    serial2: 'smallint',
    varchar: 'string',
    'character varying': 'string',
    varchar2: 'string',
    nvarchar: 'string',
    nvarchar2: 'string',
    char: 'string',
    character: 'string',
    nchar: 'string',
    text: 'string',
    string: 'string',
    decimal: 'decimal',
    numeric: 'decimal',
    bool: 'boolean',
    boolean: 'boolean',
    uuid: 'uuid',
    uniqueidentifier: 'uuid',
};

/**
 * Normalise a column type for FK comparison: case-insensitive, length/precision
 * arguments dropped (VARCHAR(50) ≈ VARCHAR(100), DECIMAL(10,2) ≈ NUMERIC(12,2)), aliases folded.
 * @param {string} type - Column type as written in the YAML
 * @returns {string} Type family
 */
function typeFamily(type) {
    const base = String(type)
        .toLowerCase()
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return TYPE_FAMILIES[base] || base;
}

/**
 * Find schema problems that don't stop the diagram rendering.
 * Codes: fk-missing-table, fk-missing-column (error); no-primary-key, fk-type-mismatch
 * (warning); orphan-table (info) — a table with no FK to or from another table
 * (a self-reference alone still counts as orphan).
 * Malformed input (non-object tables/columns, FKs without table or column, composite
 * FKs whose column counts differ) is validateYAML's job and is skipped here.
 * @param {Object} data - Parsed YAML data
 * @returns {Array<{severity: string, code: string, table: string, column?: string, message: string}>}
 */
export function lintSchema(data) {
    const findings = [];
    const tables = isPlainObject(data?.tables) ? data.tables : {};
    const linked = new Set();

    Object.entries(tables).forEach(([tableName, table]) => {
        const columns = Array.isArray(table?.columns) ? table.columns.filter(isPlainObject) : [];

        if (!columns.some(c => c.primary_key)) {
            findings.push({
                severity: 'warning',
                code: 'no-primary-key',
                table: tableName,
                message: `Table "${tableName}" has no primary key`,
            });
        }

        // Single-column and composite FKs alike; a composite one is checked column pair by pair
        tableForeignKeys(table).forEach(fk => {
            const refTable = fk.refTable;
            if (!refTable || fk.refColumns.length !== fk.columns.length) return;
            if (fk.refColumns.some(c => !c)) return;

            if (!Object.prototype.hasOwnProperty.call(tables, refTable)) {
                const source =
                    fk.columns.length === 1
                        ? `${tableName}.${fk.columns[0]}`
                        : `${tableName} (${fk.columns.join(', ')})`;
                findings.push({
                    severity: 'error',
                    code: 'fk-missing-table',
                    table: tableName,
                    column: fk.columns[0],
                    message: `${source} references missing table "${refTable}"`,
                });
                return;
            }

            if (refTable !== tableName) {
                linked.add(tableName);
                linked.add(refTable);
            }

            fk.columns.forEach((columnName, i) => {
                const refColumnName = fk.refColumns[i];
                const source = `${tableName}.${columnName}`;
                const target = resolveFkTarget(tables, { table: refTable, column: refColumnName });

                if (target.missing === 'column') {
                    findings.push({
                        severity: 'error',
                        code: 'fk-missing-column',
                        table: tableName,
                        column: columnName,
                        message: `${source} references missing column "${refColumnName}" on table "${refTable}"`,
                    });
                    return;
                }

                const column = columns.find(c => c.name === columnName);
                const refType = target.refColumn.type;
                if (column?.type && refType && typeFamily(column.type) !== typeFamily(refType)) {
                    findings.push({
                        severity: 'warning',
                        code: 'fk-type-mismatch',
                        table: tableName,
                        column: columnName,
                        message: `${source} (${column.type}) doesn't match ${refTable}.${refColumnName} (${refType})`,
                    });
                }
            });
        });
    });

    Object.keys(tables).forEach(tableName => {
        if (!linked.has(tableName)) {
            findings.push({
                severity: 'info',
                code: 'orphan-table',
                table: tableName,
                message: `Table "${tableName}" has no relationships to other tables`,
            });
        }
    });

    return findings;
}

/**
 * Calculate distance between two points
 * @param {Object} p1 - First point {x, y}
 * @param {Object} p2 - Second point {x, y}
 * @returns {number} Distance
 */
export function distance(p1, p2) {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Check if two rectangles overlap
 * @param {Object} rect1 - First rectangle {x, y, width, height}
 * @param {Object} rect2 - Second rectangle {x, y, width, height}
 * @returns {boolean} True if rectangles overlap
 */
export function rectanglesOverlap(rect1, rect2) {
    return !(
        rect1.x + rect1.width <= rect2.x ||
        rect2.x + rect2.width <= rect1.x ||
        rect1.y + rect1.height <= rect2.y ||
        rect2.y + rect2.height <= rect1.y
    );
}

/**
 * Check if a point is inside a rectangle
 * @param {Object} point - Point {x, y}
 * @param {Object} rect - Rectangle {x, y, width, height}
 * @returns {boolean} True if point is inside rectangle
 */
export function pointInRectangle(point, rect) {
    return (
        point.x >= rect.x &&
        point.x <= rect.x + rect.width &&
        point.y >= rect.y &&
        point.y <= rect.y + rect.height
    );
}

/**
 * Clamp a value between min and max
 * @param {number} value - Value to clamp
 * @param {number} min - Minimum value
 * @param {number} max - Maximum value
 * @returns {number} Clamped value
 */
export function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

/**
 * Pan that keeps the screen point `anchor` fixed while zooming from zoom to newZoom.
 * pan' = p - (p - pan) * newZoom / zoom
 * @param {number} zoom - Current zoom
 * @param {{x: number, y: number}} pan - Current pan in screen pixels
 * @param {number} newZoom - Target zoom
 * @param {{x: number, y: number}} anchor - Screen point relative to the viewport
 * @returns {{x: number, y: number}} New pan
 */
export function zoomAnchoredPan(zoom, pan, newZoom, anchor) {
    const ratio = newZoom / zoom;
    return {
        x: anchor.x - (anchor.x - pan.x) * ratio,
        y: anchor.y - (anchor.y - pan.y) * ratio,
    };
}

/**
 * Smallest pan that brings a canvas-space rect into the viewport, with a margin.
 * Returns the pan unchanged on an axis where the rect is already visible. A rect
 * too large to fit with margins on an axis is aligned to its top/left edge.
 * @param {number} zoom - Current zoom
 * @param {{x: number, y: number}} pan - Current pan in screen pixels
 * @param {{x: number, y: number, width: number, height: number}} rect - Rect in canvas (unzoomed) coordinates
 * @param {{width: number, height: number}} view - Viewport size in screen pixels
 * @param {number} [margin=16] - Screen pixels to keep between the rect and the viewport edge
 * @returns {{x: number, y: number}} New pan
 */
export function panToRevealRect(zoom, pan, rect, view, margin = 16) {
    const reveal = (offset, start, size, viewSize) => {
        const s = start * zoom + offset;
        const e = s + size * zoom;
        if (s >= margin && e <= viewSize - margin) return offset;
        if (s < margin || e - s > viewSize - 2 * margin) return offset + margin - s;
        return offset + viewSize - margin - e;
    };
    return {
        x: reveal(pan.x, rect.x, rect.width, view.width),
        y: reveal(pan.y, rect.y, rect.height, view.height),
    };
}

/**
 * Zoom and pan for a two-finger pinch: scales by the change in finger distance
 * around the gesture's starting midpoint, and follows the midpoint as it moves.
 * @param {number} startZoom - Zoom when the gesture began
 * @param {{x: number, y: number}} startPan - Pan when the gesture began
 * @param {{x: number, y: number}} startMid - Midpoint of the fingers at the start, relative to the viewport
 * @param {{x: number, y: number}} mid - Current midpoint of the fingers, relative to the viewport
 * @param {number} startDistance - Distance between the fingers at the start
 * @param {number} distance - Current distance between the fingers
 * @param {number} minZoom - Lowest allowed zoom
 * @param {number} maxZoom - Highest allowed zoom
 * @returns {{zoom: number, pan: {x: number, y: number}}} New view transform
 */
export function pinchTransform(
    startZoom,
    startPan,
    startMid,
    mid,
    startDistance,
    distance,
    minZoom,
    maxZoom
) {
    const zoom = clamp(startZoom * (distance / startDistance), minZoom, maxZoom);
    const anchored = zoomAnchoredPan(startZoom, startPan, zoom, startMid);
    return {
        zoom,
        pan: { x: anchored.x + mid.x - startMid.x, y: anchored.y + mid.y - startMid.y },
    };
}

/**
 * Display settings for a diagram: the user's own preferences, overridden by whatever the
 * file's `settings:` block sets validly. The preferences themselves are not changed.
 * @param {Object} data - Parsed YAML model
 * @param {{isDetailedView: boolean, columnDisplayMode: string, maxVisibleColumns: number}} prefs
 * @returns {{isDetailedView: boolean, columnDisplayMode: string, maxVisibleColumns: number}}
 */
export function displaySettingsFor(data, prefs) {
    const result = { ...prefs };
    const file = isPlainObject(data?.settings) ? data.settings : {};
    if (file.detail_mode === 'simple' || file.detail_mode === 'detailed') {
        result.isDetailedView = file.detail_mode === 'detailed';
    }
    if (file.column_mode === 'all' || file.column_mode === 'key-ref-only') {
        result.columnDisplayMode = file.column_mode;
    }
    const maxVisible = Number.parseInt(file.max_visible_columns, 10);
    if (Number.isFinite(maxVisible) && maxVisible > 0) result.maxVisibleColumns = maxVisible;
    return result;
}

/**
 * Save data to localStorage
 * @param {string} key - Storage key
 * @param {*} data - Data to save
 * @returns {boolean} Success status
 */
export function saveToStorage(key, data) {
    try {
        localStorage.setItem(key, JSON.stringify(data));
        return true;
    } catch (error) {
        console.error('Error saving to localStorage:', error);
        return false;
    }
}

/**
 * Load data from localStorage
 * @param {string} key - Storage key
 * @param {*} defaultValue - Default value if key doesn't exist
 * @returns {*} Retrieved data or default value
 */
export function loadFromStorage(key, defaultValue = null) {
    try {
        const item = localStorage.getItem(key);
        return item ? JSON.parse(item) : defaultValue;
    } catch (error) {
        console.error('Error loading from localStorage:', error);
        return defaultValue;
    }
}

/**
 * Remove data from localStorage
 * @param {string} key - Storage key
 */
export function removeFromStorage(key) {
    try {
        localStorage.removeItem(key);
    } catch (error) {
        console.error('Error removing from localStorage:', error);
    }
}

/**
 * Give text the line endings another text uses: CRLF if that has any, else LF.
 * @param {string} text
 * @param {string} reference
 * @returns {string}
 */
export function matchLineEndings(text, reference) {
    return text.replace(/\r?\n/g, reference.includes('\r\n') ? '\r\n' : '\n');
}

/**
 * File name (without extension) for exporting a diagram.
 * @param {string} name - Diagram name
 * @returns {string} The name with characters file systems reject, and spaces, made dashes
 */
export function exportBaseName(name) {
    const dashed = (name || '').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
    return dashed || 'schema';
}

/**
 * Download data as a file
 * @param {string} content - File content
 * @param {string} filename - File name
 * @param {string} mimeType - MIME type
 */
export function downloadFile(content, filename, mimeType = 'text/plain') {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

/** Most error toasts shown at once; a new one dismisses the oldest. */
export const MAX_ERROR_TOASTS = 3;

/**
 * Show toast notification
 * @param {string} message - Message to display
 * @param {string} type - Notification type (success, error, warning, info)
 * @param {number} duration - Duration in milliseconds. Ignored for errors, which stay until
 *     dismissed with their close button.
 * @returns {HTMLElement|undefined} The toast, with a dismiss() method
 */
export function showToast(message, type = 'info', duration = 3000) {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const isError = type === 'error';
    if (isError) {
        const errors = [...container.querySelectorAll('.toast-error:not(.toast-leaving)')];
        // The same error again adds nothing
        const same = errors.find(el => el.dataset.message === message);
        if (same) return same;
        // Keep the screen usable: the oldest errors make room for the newest
        while (errors.length >= MAX_ERROR_TOASTS) errors.shift().dismiss();
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.setAttribute('role', isError ? 'alert' : 'status');
    toast.setAttribute('aria-live', isError ? 'assertive' : 'polite');

    const text = document.createElement('span');
    text.className = 'toast-message';
    text.textContent = message;
    toast.appendChild(text);

    let removed = false;
    toast.dismiss = () => {
        if (removed) return;
        removed = true;
        toast.classList.remove('show');
        toast.classList.add('toast-leaving');
        setTimeout(() => toast.remove(), 300);
    };

    if (isError) {
        toast.dataset.message = message;
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'toast-close';
        close.setAttribute('aria-label', 'Dismiss notification');
        close.textContent = '✕';
        close.addEventListener('click', toast.dismiss);
        toast.appendChild(close);
    }

    container.appendChild(toast);

    // Trigger animation
    setTimeout(() => toast.classList.add('show'), 10);

    if (!isError) setTimeout(toast.dismiss, duration);
    return toast;
}

/**
 * Escape HTML to prevent XSS
 * @param {string} text - Text to escape
 * @returns {string} Escaped text
 */
export function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    // `innerHTML` will escape characters like & < > but not quotes,
    // so explicitly replace double and single quotes as well.
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}

/**
 * Parse URL parameters
 * @returns {Object} URL parameters as key-value pairs
 */
export function getUrlParams() {
    const params = {};
    const searchParams = new URLSearchParams(window.location.search);
    for (const [key, value] of searchParams) {
        params[key] = value;
    }
    return params;
}

/**
 * Update URL parameters without reload
 * @param {Object} params - Parameters to update
 */
export function updateUrlParams(params) {
    const url = new URL(window.location);
    Object.keys(params).forEach(key => {
        if (params[key] === null || params[key] === undefined) {
            url.searchParams.delete(key);
        } else {
            url.searchParams.set(key, params[key]);
        }
    });
    window.history.pushState({}, '', url);
}

/**
 * Validate a `?src=` schema URL. Only https: URLs are accepted, and credentials in the
 * URL are rejected.
 * @param {string|null|undefined} raw - The raw parameter value
 * @returns {{url: string|null, error: string|null}} The normalised URL, or why it was rejected
 */
export function parseSourceUrl(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return { url: null, error: 'The source URL is empty' };

    let parsed;
    try {
        parsed = new URL(text);
    } catch {
        return { url: null, error: 'The source URL is not a valid URL' };
    }
    if (parsed.protocol !== 'https:') {
        return { url: null, error: 'Only https: source URLs are supported' };
    }
    if (parsed.username || parsed.password) {
        return { url: null, error: 'Source URLs must not contain credentials' };
    }
    return { url: parsed.href, error: null };
}

/**
 * The file name at the end of a URL's path (query and fragment ignored), used to pick an
 * importer by extension.
 * @param {string} url
 * @returns {string} The decoded file name, or '' when the path has none
 */
export function fileNameFromUrl(url) {
    let pathname;
    try {
        pathname = new URL(url).pathname;
    } catch {
        return '';
    }
    const last = pathname.split('/').pop() || '';
    try {
        return decodeURIComponent(last);
    } catch {
        return last;
    }
}

/**
 * Detect if user prefers dark mode
 * @returns {boolean} True if dark mode is preferred
 */
export function prefersDarkMode() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * Request animation frame with fallback
 * @param {Function} callback - Callback function
 * @returns {number} Request ID
 */
export function requestFrame(callback) {
    return window.requestAnimationFrame(callback);
}

/**
 * Cancel animation frame
 * @param {number} id - Request ID
 */
export function cancelFrame(id) {
    window.cancelAnimationFrame(id);
}

/**
 * Create SVG element
 * @param {string} type - SVG element type
 * @param {Object} attributes - Element attributes
 * @returns {SVGElement} Created SVG element
 */
export function createSVGElement(type, attributes = {}) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', type);
    Object.keys(attributes).forEach(key => {
        element.setAttribute(key, attributes[key]);
    });
    return element;
}

/**
 * Copy text to clipboard
 * @param {string} text - Text to copy
 * @returns {Promise<boolean>} Success status
 */
export async function copyToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        // Fallback for older browsers
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const success = document.execCommand('copy');
        document.body.removeChild(textarea);
        return success;
    }
}

/**
 * Set or remove one key of a table's `view:` block by editing the YAML text
 * in place, so comments and formatting elsewhere are untouched.
 * Returns null when the text has a shape it can't safely patch (flow-style
 * table or view, missing table); callers should fall back to a full re-dump.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key under `tables:`
 * @param {string} key - View key (e.g. detail_mode)
 * @param {string|number|null} value - New value, or null to remove the key
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function patchTableViewYaml(text, tableName, key, value) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const indentOf = line => line.match(/^ */)[0].length;
    const isContent = line => line.trim() !== '' && !line.trim().startsWith('#');
    const keyMatch = (line, name) => {
        const m = line.match(/^\s*(?:"([^"]*)"|'([^']*)'|([^\s:#'"][^:#]*?))\s*:(?:\s+(.*))?$/);
        if (!m || (m[1] ?? m[2] ?? m[3]) !== name) return null;
        const rest = (m[4] || '').replace(/^#.*$/, '').trim();
        return { rest };
    };
    // End (exclusive) of the block opened at `start`: next content line with indent <= parentIndent
    const blockEnd = (start, parentIndent, from = start + 1) => {
        let last = start;
        for (let i = from; i < lines.length; i++) {
            if (!isContent(lines[i])) continue;
            if (indentOf(lines[i]) <= parentIndent) break;
            last = i;
        }
        return last + 1;
    };
    const childIndent = (start, end) => {
        for (let i = start + 1; i < end; i++) {
            if (isContent(lines[i])) return indentOf(lines[i]);
        }
        return -1;
    };

    const tablesIdx = lines.findIndex(l => /^tables\s*:\s*(#.*)?$/.test(l));
    if (tablesIdx < 0) return null;
    const tablesEnd = blockEnd(tablesIdx, 0);
    const tableIndent = childIndent(tablesIdx, tablesEnd);
    if (tableIndent < 0) return null;

    let tableIdx = -1;
    for (let i = tablesIdx + 1; i < tablesEnd; i++) {
        if (
            isContent(lines[i]) &&
            indentOf(lines[i]) === tableIndent &&
            keyMatch(lines[i], tableName)
        ) {
            tableIdx = i;
            break;
        }
    }
    if (tableIdx < 0 || keyMatch(lines[tableIdx], tableName).rest !== '') return null;

    const tableEnd = blockEnd(tableIdx, tableIndent);
    const propIndent = childIndent(tableIdx, tableEnd);
    if (propIndent < 0) return null;
    const pad = ' '.repeat(propIndent);
    const step = '  ';

    let viewIdx = -1;
    for (let i = tableIdx + 1; i < tableEnd; i++) {
        if (
            isContent(lines[i]) &&
            indentOf(lines[i]) === propIndent &&
            keyMatch(lines[i], 'view')
        ) {
            viewIdx = i;
            break;
        }
    }

    if (viewIdx < 0) {
        if (value === null) return lines.join(eol);
        // Insert after the table's last content line so trailing comments stay with the next table
        lines.splice(
            blockEnd(tableIdx, tableIndent),
            0,
            `${pad}view:`,
            `${pad}${step}${key}: ${value}`
        );
        return lines.join(eol);
    }
    if (keyMatch(lines[viewIdx], 'view').rest !== '') return null;

    const viewEnd = blockEnd(viewIdx, propIndent);
    const viewIndent = childIndent(viewIdx, viewEnd);
    const vpad = viewIndent < 0 ? pad + step : ' '.repeat(viewIndent);
    let keyIdx = -1;
    for (let i = viewIdx + 1; i < viewEnd; i++) {
        if (isContent(lines[i]) && indentOf(lines[i]) === viewIndent && keyMatch(lines[i], key)) {
            keyIdx = i;
            break;
        }
    }

    if (keyIdx >= 0) {
        if (value === null) {
            lines.splice(keyIdx, 1);
        } else {
            const comment = lines[keyIdx].match(/\s+#.*$/);
            lines[keyIdx] = `${vpad}${key}: ${value}${comment ? comment[0] : ''}`;
        }
    } else if (value !== null) {
        lines.splice(blockEnd(viewIdx, propIndent), 0, `${vpad}${key}: ${value}`);
    }

    // Drop an emptied view: block
    const newViewEnd = blockEnd(viewIdx, propIndent);
    if (childIndent(viewIdx, newViewEnd) < 0) {
        lines.splice(viewIdx, newViewEnd - viewIdx);
    }
    return lines.join(eol);
}

/**
 * Add or replace a saved view, keyed by a slug of its name.
 * @param {Object|null} views - Existing `views` mapping (not mutated)
 * @param {string} name - Display name
 * @param {string[]} tables - Tables the view shows
 * @param {Object<string, {x: number, y: number}>} positions - Positions by table (rounded; others skipped)
 * @returns {{views: Object, key: string}} New mapping and the key the view was stored under
 */
export function upsertView(views, name, tables, positions) {
    const key =
        name
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '') || 'view';
    const view = { name: name.trim(), tables: [...tables] };
    const rounded = {};
    tables.forEach(table => {
        const p = positions[table];
        if (p) rounded[table] = { x: Math.round(p.x), y: Math.round(p.y) };
    });
    if (Object.keys(rounded).length > 0) view.positions = rounded;
    return { views: { ...(views || {}), [key]: view }, key };
}

/**
 * Find the tables matching a search query. A plain query matches table names and
 * descriptions and column names and descriptions; a `table:`, `col:` or `type:` prefix
 * narrows it to table names, column names or column types. Matching is case-insensitive
 * and substring-based.
 * @param {Object} tables - Table definitions keyed by table name
 * @param {string} query - Raw search text
 * @returns {{tables: string[], columns: Object<string, string[]>}} Matching table names
 *     (in schema order) and, per table, the names of its matching columns
 */
export function searchTables(tables, query) {
    const result = { tables: [], columns: {} };
    const prefixed = /^(table|col|type):/i.exec(query.trim());
    const scope = prefixed ? prefixed[1].toLowerCase() : 'any';
    const term = (prefixed ? query.trim().slice(prefixed[0].length) : query).trim().toLowerCase();
    if (!term || !tables) return result;

    const has = value => typeof value === 'string' && value.toLowerCase().includes(term);

    Object.entries(tables).forEach(([name, table]) => {
        const columns = Array.isArray(table?.columns) ? table.columns : [];
        let tableMatch = false;
        if (scope === 'table' || scope === 'any') {
            tableMatch = has(name) || (scope === 'any' && has(table?.description));
        }
        const columnMatches = [];
        if (scope !== 'table') {
            columns.forEach(column => {
                const hit =
                    scope === 'type'
                        ? has(column?.type)
                        : has(column?.name) || (scope === 'any' && has(column?.description));
                if (hit) columnMatches.push(column.name);
            });
        }
        if (tableMatch || columnMatches.length > 0) {
            result.tables.push(name);
            if (columnMatches.length > 0) result.columns[name] = columnMatches;
        }
    });
    return result;
}

/**
 * Replace (or append, or remove) a top-level YAML key's block by editing the text,
 * so comments and formatting elsewhere are untouched. Comment lines directly after
 * the block stay with whatever follows it.
 * @param {string} text - YAML source
 * @param {string} key - Top-level key (e.g. views)
 * @param {string|null} block - Replacement block starting with `key:`, or null to remove it
 * @returns {string} Patched YAML
 */
export function replaceTopLevelYamlBlock(text, key, block) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const blockLines = block === null ? [] : block.replace(/\s+$/, '').split(/\r?\n/);
    const start = lines.findIndex(l => new RegExp(`^${key}\\s*:`).test(l));

    if (start < 0) {
        if (block === null) return text;
        while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
        return [...lines, '', ...blockLines, ''].join(eol);
    }

    let end = start + 1;
    for (let i = start + 1; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (trimmed === '' || trimmed.startsWith('#')) continue;
        if (!/^\s/.test(lines[i])) break;
        end = i + 1;
    }
    lines.splice(start, end - start, ...blockLines);
    return lines.join(eol);
}

/**
 * Write table positions into the YAML text as its top-level `layout:` block, or remove the
 * block. The rest of the text is untouched. Text that isn't a valid mapping, or that can't be
 * patched without changing anything else, is returned as it is.
 * @param {string} text - YAML source
 * @param {Object<string, {x: number, y: number}>|null} positions - Positions by table (rounded),
 *     or null to remove the block
 * @param {{load: Function, dump: Function}} yaml - js-yaml
 * @returns {string} Patched YAML
 */
export function setLayoutBlock(text, positions, yaml) {
    try {
        const data = yaml.load(text);
        if (!isPlainObject(data)) return text;
        const rest = { ...data };
        delete rest.layout;

        let layout;
        if (positions && Object.keys(positions).length > 0) {
            const rounded = Object.entries(positions).map(([table, p]) => [
                table,
                { x: Math.round(p.x), y: Math.round(p.y) },
            ]);
            layout = { positions: Object.fromEntries(rounded) };
        }
        const block = layout ? yaml.dump({ layout }, { lineWidth: -1, flowLevel: 3 }) : null;

        const patched = replaceTopLevelYamlBlock(text, 'layout', block);
        const { layout: written, ...others } = yaml.load(patched);
        const same =
            JSON.stringify(others) === JSON.stringify(rest) &&
            JSON.stringify(written) === JSON.stringify(layout);
        return same ? patched : text;
    } catch {
        return text;
    }
}

const HEX_COLOR = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_COLOR = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i;

/**
 * Parse a CSS colour into {r, g, b, a}. Handles #rgb, #rgba, #rrggbb, #rrggbbaa
 * and rgb()/rgba(); anything else (named colours, hsl(), ...) is normalised via
 * a canvas fillStyle round-trip when a canvas is available.
 * @param {string} color - CSS colour string
 * @returns {{r: number, g: number, b: number, a: number}|null} null if unparseable
 */
export function parseColor(color, allowCanvas = true) {
    if (typeof color !== 'string') return null;
    const value = color.trim();

    if (HEX_COLOR.test(value)) {
        let hex = value.slice(1);
        if (hex.length <= 4) hex = hex.replace(/./g, '$&$&');
        const alpha = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
        return {
            r: parseInt(hex.slice(0, 2), 16),
            g: parseInt(hex.slice(2, 4), 16),
            b: parseInt(hex.slice(4, 6), 16),
            a: alpha,
        };
    }

    const rgb = RGB_COLOR.exec(value);
    if (rgb) {
        const alpha =
            rgb[4] === undefined
                ? 1
                : rgb[4].endsWith('%')
                  ? parseFloat(rgb[4]) / 100
                  : parseFloat(rgb[4]);
        return {
            r: Math.min(255, Math.round(parseFloat(rgb[1]))),
            g: Math.min(255, Math.round(parseFloat(rgb[2]))),
            b: Math.min(255, Math.round(parseFloat(rgb[3]))),
            a: Math.min(1, alpha),
        };
    }

    if (!allowCanvas || !value || typeof document === 'undefined') return null;
    try {
        const ctx = document.createElement('canvas').getContext('2d');
        if (!ctx) return null;
        // An invalid colour leaves fillStyle unchanged, so probe with two different seeds.
        ctx.fillStyle = '#000000';
        ctx.fillStyle = value;
        const first = ctx.fillStyle;
        ctx.fillStyle = '#ffffff';
        ctx.fillStyle = value;
        if (first !== ctx.fillStyle) return null;
        return parseColor(first, false);
    } catch {
        return null;
    }
}

/**
 * WCAG relative luminance of an {r, g, b} colour.
 * @param {{r: number, g: number, b: number}} rgb
 * @returns {number}
 */
export function relativeLuminance({ r, g, b }) {
    const [lr, lg, lb] = [r, g, b].map(channel => {
        const v = channel / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/**
 * WCAG contrast ratio between two parsed colours (1 to 21).
 * @param {{r: number, g: number, b: number}} a
 * @param {{r: number, g: number, b: number}} b
 * @returns {number}
 */
export function contrastRatio(a, b) {
    const la = relativeLuminance(a);
    const lb = relativeLuminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Pick whichever of the dark/light text colours has the higher contrast ratio
 * against the background. Falls back to the light colour if the background
 * cannot be parsed.
 * @param {string} background - CSS colour string
 * @param {string} [dark] - Dark text candidate (#rrggbb)
 * @param {string} [light] - Light text candidate (#rrggbb)
 * @returns {string} The chosen text colour
 */
export function pickTextColor(background, dark = '#0d1f2d', light = '#f8fbff') {
    const bg = parseColor(background);
    if (!bg) return light;
    return contrastRatio(bg, parseColor(dark)) > contrastRatio(bg, parseColor(light))
        ? dark
        : light;
}

/**
 * Return a colour as rgba() with the given alpha; unparseable input is returned unchanged.
 * @param {string} color - CSS colour string
 * @param {number} alpha - 0..1
 * @returns {string}
 */
export function withAlpha(color, alpha) {
    const c = parseColor(color);
    return c ? `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})` : color;
}
