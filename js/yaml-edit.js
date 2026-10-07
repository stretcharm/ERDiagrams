// Surgical edits to a schema's YAML text — add, rename and delete columns, set foreign keys —
// so comments and formatting elsewhere survive. Each function returns null when the text has a
// shape it can't safely patch (flow style, missing table or column); callers should then fall
// back to a full re-dump.

const indentOf = line => line.match(/^ */)[0].length;
const isContent = line => line.trim() !== '' && !line.trim().startsWith('#');

/**
 * Parse a `key: value  # comment` line; the key may follow a list dash.
 * @param {string} line - YAML line
 * @returns {{prefix: string, rawKey: string, key: string, value: string, comment: string}|null}
 */
function parseKey(line) {
    const m = line.match(/^(\s*(?:-\s+)?)("[^"]*"|'[^']*'|[^\s:#'"-][^:#]*?)\s*:(?:\s+(.*))?$/);
    if (!m) return null;
    const rest = m[3] || '';
    const hash = rest.match(/(?:^|\s+)#.*$/);
    const value = (hash ? rest.slice(0, hash.index) : rest).trim();
    const comment = hash ? (hash.index === 0 ? ` ${hash[0]}` : hash[0]) : '';
    return { prefix: m[1], rawKey: m[2], key: unquote(m[2]), value, comment };
}

/**
 * Strip the quotes from a scalar as written in the YAML.
 * @param {string} text - Scalar text
 * @returns {string} Scalar value
 */
function unquote(text) {
    if (/^'.*'$/.test(text)) return text.slice(1, -1).replace(/''/g, "'");
    if (/^".*"$/.test(text)) return text.slice(1, -1).replace(/\\"/g, '"');
    return text;
}

/**
 * Write a string as a YAML scalar, quoting it unless it is plainly safe.
 * @param {string} value - Value
 * @returns {string} YAML scalar
 */
export function yamlScalar(value) {
    const text = String(value);
    const plain =
        /^[A-Za-z_][\w ().,$-]*$/.test(text) &&
        !/\s$/.test(text) &&
        !/^(true|false|yes|no|on|off|null|y|n)$/i.test(text);
    return plain ? text : `'${text.replace(/'/g, "''")}'`;
}

// End (exclusive) of the block opened at `start`: its last content line with indent > parentIndent
function blockEnd(lines, start, parentIndent) {
    let last = start;
    for (let i = start + 1; i < lines.length; i++) {
        if (!isContent(lines[i])) continue;
        if (indentOf(lines[i]) <= parentIndent) break;
        last = i;
    }
    return last + 1;
}

function childIndent(lines, start, end) {
    for (let i = start + 1; i < end; i++) {
        if (isContent(lines[i])) return indentOf(lines[i]);
    }
    return -1;
}

/**
 * Block-style tables under the top-level `tables:` key.
 * @returns {Array<{name: string, start: number, end: number, indent: number, propIndent: number}>}
 */
function listTables(lines) {
    const tablesIdx = lines.findIndex(l => /^tables\s*:\s*(#.*)?$/.test(l));
    if (tablesIdx < 0) return [];
    const tablesEnd = blockEnd(lines, tablesIdx, 0);
    const indent = childIndent(lines, tablesIdx, tablesEnd);
    const tables = [];
    for (let i = tablesIdx + 1; i < tablesEnd; i++) {
        if (!isContent(lines[i]) || indentOf(lines[i]) !== indent) continue;
        const parsed = parseKey(lines[i]);
        if (!parsed || parsed.value !== '') continue;
        const end = blockEnd(lines, i, indent);
        tables.push({
            name: parsed.key,
            start: i,
            end,
            indent,
            propIndent: childIndent(lines, i, end),
        });
    }
    return tables;
}

/**
 * Keys of a block mapping at `indent` within [start, end), by name -> line index.
 * `start` may be a list item's dash line holding the first key.
 */
function mappingKeys(lines, start, end, indent) {
    const keys = {};
    for (let i = start; i < end; i++) {
        if (!isContent(lines[i])) continue;
        const parsed = parseKey(lines[i]);
        if (parsed && parsed.prefix.length === indent && !(parsed.key in keys)) {
            keys[parsed.key] = i;
        }
    }
    return keys;
}

/**
 * Locate a table's `columns:` list and its items.
 * @returns {{table: Object, end: number, items: Array<Object>}|null}
 */
function findColumns(lines, tableName) {
    const table = listTables(lines).find(t => t.name === tableName);
    if (!table || table.propIndent < 0) return null;
    const colIdx = mappingKeys(lines, table.start + 1, table.end, table.propIndent).columns;
    if (colIdx === undefined || parseKey(lines[colIdx]).value !== '') return null;

    const items = [];
    let dashIndent = -1;
    let last = colIdx;
    for (let i = colIdx + 1; i < table.end; i++) {
        if (!isContent(lines[i])) continue;
        const indent = indentOf(lines[i]);
        const isDash = /^-(\s|$)/.test(lines[i].trim());
        if (dashIndent < 0) {
            if (!isDash || indent < table.propIndent) return null;
            dashIndent = indent;
        }
        if (indent < dashIndent || (indent === dashIndent && !isDash)) break;
        if (indent === dashIndent) items.push({ start: i });
        last = i;
        items[items.length - 1].end = i + 1;
    }
    if (items.length === 0) return null;

    items.forEach(item => {
        const first = parseKey(lines[item.start]);
        item.dashIndent = dashIndent;
        if (first) {
            item.keyIndent = first.prefix.length;
        } else if (lines[item.start].trim() === '-') {
            item.keyIndent = childIndent(lines, item.start, item.end);
        } else {
            item.keyIndent = -1; // flow-style or scalar item
        }
        item.keys =
            item.keyIndent < 0 ? {} : mappingKeys(lines, item.start, item.end, item.keyIndent);
        const nameIdx = item.keys.name;
        item.name = nameIdx === undefined ? null : unquote(parseKey(lines[nameIdx]).value);
    });
    return { table, end: last + 1, items };
}

function findColumn(lines, tableName, columnName) {
    const cols = findColumns(lines, tableName);
    if (!cols) return null;
    const item = cols.items.find(it => it.name === columnName);
    return item ? { ...item, table: cols.table } : null;
}

// Replace the value on a `key: value` line, keeping its prefix and trailing comment
function setValue(lines, idx, value) {
    const parsed = parseKey(lines[idx]);
    lines[idx] = `${parsed.prefix}${parsed.rawKey}: ${value}${parsed.comment}`;
}

const split = text => ({
    eol: text.includes('\r\n') ? '\r\n' : '\n',
    lines: text.split(/\r?\n/),
});

/**
 * Append a column to the end of a table's `columns:` list.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key under `tables:`
 * @param {{name: string, type: string}} column - New column
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function addColumnYaml(text, tableName, column) {
    const { eol, lines } = split(text);
    const cols = findColumns(lines, tableName);
    const model = cols?.items[cols.items.length - 1];
    if (!model || model.keyIndent < 0) return null;
    const dash = `${' '.repeat(model.dashIndent)}-${' '.repeat(model.keyIndent - model.dashIndent - 1)}`;
    lines.splice(
        cols.end,
        0,
        `${dash}name: ${yamlScalar(column.name)}`,
        `${' '.repeat(model.keyIndent)}type: ${yamlScalar(column.type)}`
    );
    return lines.join(eol);
}

/**
 * Remove a column (its whole list item) from a table.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key under `tables:`
 * @param {string} columnName - Column to remove
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function deleteColumnYaml(text, tableName, columnName) {
    const { eol, lines } = split(text);
    const item = findColumn(lines, tableName, columnName);
    if (!item) return null;
    lines.splice(item.start, item.end - item.start);
    return lines.join(eol);
}

/**
 * Rename a column and every foreign key that references it.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key under `tables:`
 * @param {string} oldName - Current column name
 * @param {string} newName - New column name
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function renameColumnYaml(text, tableName, oldName, newName) {
    const { eol, lines } = split(text);
    const item = findColumn(lines, tableName, oldName);
    if (!item) return null;
    setValue(lines, item.keys.name, yamlScalar(newName));

    // Line count is unchanged by setValue, so indices stay valid while scanning
    for (const table of listTables(lines)) {
        const cols = findColumns(lines, table.name);
        if (!cols) continue;
        for (const col of cols.items) {
            const fkIdx = col.keys.foreign_key;
            if (fkIdx === undefined) continue;
            if (parseKey(lines[fkIdx]).value !== '') {
                // Flow-style foreign key: can't patch it if it might point here
                if (lines[fkIdx].includes(oldName)) return null;
                continue;
            }
            const fkEnd = blockEnd(lines, fkIdx, col.keyIndent);
            const fk = mappingKeys(lines, fkIdx + 1, fkEnd, childIndent(lines, fkIdx, fkEnd));
            if (fk.table === undefined || fk.column === undefined) continue;
            if (
                unquote(parseKey(lines[fk.table]).value) === tableName &&
                unquote(parseKey(lines[fk.column]).value) === oldName
            ) {
                setValue(lines, fk.column, yamlScalar(newName));
            }
        }
    }
    return lines.join(eol);
}

/**
 * Set a column's foreign key target and cardinality, keeping any other keys
 * (on_delete, on_update) and comments of an existing `foreign_key:` block.
 * @param {string} text - YAML source
 * @param {string} tableName - Table holding the FK column
 * @param {string} columnName - FK column
 * @param {{table: string, column: string, cardinality: string}} fk - Target and cardinality
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function setForeignKeyYaml(text, tableName, columnName, fk) {
    const { eol, lines } = split(text);
    const item = findColumn(lines, tableName, columnName);
    if (!item) return null;
    const step = item.table.propIndent - item.table.indent || 2;
    const entries = ['table', 'column', 'cardinality'].map(key => [key, yamlScalar(fk[key])]);
    const fkIdx = item.keys.foreign_key;

    if (fkIdx === undefined) {
        const pad = ' '.repeat(item.keyIndent);
        lines.splice(
            item.end,
            0,
            `${pad}foreign_key:`,
            ...entries.map(([key, value]) => `${pad}${' '.repeat(step)}${key}: ${value}`)
        );
        return lines.join(eol);
    }
    if (parseKey(lines[fkIdx]).value !== '') return null;

    for (const [key, value] of entries) {
        const fkEnd = blockEnd(lines, fkIdx, item.keyIndent);
        let subIndent = childIndent(lines, fkIdx, fkEnd);
        if (subIndent < 0) subIndent = item.keyIndent + step;
        const idx = mappingKeys(lines, fkIdx + 1, fkEnd, subIndent)[key];
        if (idx === undefined) {
            lines.splice(fkEnd, 0, `${' '.repeat(subIndent)}${key}: ${value}`);
        } else {
            setValue(lines, idx, value);
        }
    }
    return lines.join(eol);
}
