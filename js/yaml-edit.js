// Surgical edits to a schema's YAML text — add, rename and delete tables and columns, set table
// descriptions and foreign keys — so comments and formatting elsewhere survive. Each function
// returns null when the text has a shape it can't safely patch (flow style, missing table or
// column); callers should then fall back to a full re-dump.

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
    // A `#` inside a quoted value doesn't start a comment
    const quoted = rest.match(/^('(?:[^']|'')*'|"(?:[^"\\]|\\.)*")/);
    const from = quoted ? quoted[0].length : 0;
    const hash = rest.slice(from).match(/(?:^|\s+)#.*$/);
    const cut = hash ? from + hash.index : rest.length;
    const value = rest.slice(0, cut).trim();
    const comment = hash ? (cut === 0 ? ` ${hash[0]}` : hash[0]) : '';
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
 * Entries of a top-level mapping key (`tables:`, `groups:`, `views:`).
 * @returns {{idx: number, end: number, flow: boolean, entries: Array<{name: string, value: string,
 *     start: number, end: number, indent: number, propIndent: number}>}|null} null if the key is absent
 */
function listEntries(lines, topKey) {
    const idx = lines.findIndex(l => parseKey(l)?.prefix === '' && parseKey(l).key === topKey);
    if (idx < 0) return null;
    const end = blockEnd(lines, idx, 0);
    const result = { idx, end, flow: parseKey(lines[idx]).value !== '', entries: [] };
    if (result.flow) return result;
    const indent = childIndent(lines, idx, end);
    for (let i = idx + 1; i < end; i++) {
        if (!isContent(lines[i]) || indentOf(lines[i]) !== indent) continue;
        const parsed = parseKey(lines[i]);
        if (!parsed) continue;
        const entryEnd = blockEnd(lines, i, indent);
        result.entries.push({
            name: parsed.key,
            value: parsed.value,
            start: i,
            end: entryEnd,
            indent,
            propIndent: childIndent(lines, i, entryEnd),
        });
    }
    return result;
}

/**
 * Block-style tables under the top-level `tables:` key.
 * @returns {Array<{name: string, start: number, end: number, indent: number, propIndent: number}>}
 */
function listTables(lines) {
    return (listEntries(lines, 'tables')?.entries || []).filter(e => e.value === '');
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

const pad = n => ' '.repeat(n);

// A scalar block-list item, `- name  # comment`
const LIST_ITEM = /^(\s*-\s+)('(?:[^']|'')*'|"(?:[^"\\]|\\.)*"|[^\s#'"[{][^#]*?)(\s+#.*)?$/;
// An item of a flat flow list, `[a, 'b c', "d"]`
const FLOW_ITEM = /\s*('(?:[^']|'')*'|"(?:[^"\\]|\\.)*"|[^,]+)/g;

/**
 * Every `foreign_key` with a block-style `table:` key, by the table holding it.
 * @param {string[]} lines - YAML lines
 * @param {string} name - Table name the caller is looking for
 * @returns {Array<{owner: string, tableIdx: number}>|null} null if a part that can't be read
 *     (flow style) mentions `name`
 */
function foreignKeys(lines, name) {
    const result = [];
    const mentions = (from, to) => lines.slice(from, to).some(line => line.includes(name));
    for (const entry of listEntries(lines, 'tables')?.entries || []) {
        const cols = entry.value === '' ? findColumns(lines, entry.name) : null;
        if (!cols) {
            if (entry.value.includes(name) || mentions(entry.start + 1, entry.end)) return null;
            continue;
        }
        for (const col of cols.items) {
            if (col.keyIndent < 0 && mentions(col.start, col.end)) return null;
            const fkIdx = col.keys.foreign_key;
            if (fkIdx === undefined) continue;
            if (parseKey(lines[fkIdx]).value !== '') {
                if (lines[fkIdx].includes(name)) return null;
                continue;
            }
            const fkEnd = blockEnd(lines, fkIdx, col.keyIndent);
            const fk = mappingKeys(lines, fkIdx + 1, fkEnd, childIndent(lines, fkIdx, fkEnd));
            if (fk.table !== undefined) result.push({ owner: entry.name, tableIdx: fk.table });
        }
    }
    return result;
}

const fkTarget = (lines, ref) => unquote(parseKey(lines[ref.tableIdx]).value);

/**
 * Rename (or, with newName null, remove) a table in an entry's list of table names, e.g. a
 * group's `tables:`, written block- or flow-style. Edits `lines` in place.
 * @returns {{emptied: boolean}|null} Whether a removal left the list empty; null if it can't
 *     be patched
 */
function editNameList(lines, entry, key, oldName, newName) {
    const idx = mappingKeys(lines, entry.start + 1, entry.end, entry.propIndent)[key];
    if (idx === undefined) return { emptied: false };
    const { value } = parseKey(lines[idx]);

    if (value.startsWith('[')) {
        if (!value.endsWith(']') || /[[\]{}]/.test(value.slice(1, -1))) return null;
        const items = [...value.slice(1, -1).matchAll(FLOW_ITEM)].map(m => m[1].trim());
        const next = items.flatMap(raw => {
            if (unquote(raw) !== oldName) return [raw];
            return newName === null ? [] : [yamlScalar(newName)];
        });
        setValue(lines, idx, `[${next.join(', ')}]`);
        return { emptied: items.length > 0 && next.length === 0 };
    }
    if (value !== '') return null;

    const items = [];
    for (let i = idx + 1; i < entry.end; i++) {
        if (!isContent(lines[i])) continue;
        const indent = indentOf(lines[i]);
        const isDash = /^-(\s|$)/.test(lines[i].trim());
        if (indent < entry.propIndent || (indent === entry.propIndent && !isDash)) break;
        const m = lines[i].match(LIST_ITEM);
        if (!m) return null;
        items.push({ idx: i, m });
    }
    const hits = items.filter(item => unquote(item.m[2]) === oldName);
    if (newName !== null) {
        hits.forEach(({ idx: i, m }) => {
            lines[i] = `${m[1]}${yamlScalar(newName)}${m[3] || ''}`;
        });
        return { emptied: false };
    }
    hits.reverse().forEach(item => lines.splice(item.idx, 1));
    const emptied = hits.length > 0 && hits.length === items.length;
    if (emptied) setValue(lines, idx, '[]');
    return { emptied };
}

/**
 * Rename (or, with newName null, remove) a table's key in an entry's block mapping, e.g. a
 * view's `positions:`; removing the last key removes the mapping too. Edits `lines` in place.
 * @returns {boolean} false if it can't be patched
 */
function editNameKey(lines, entry, key, oldName, newName) {
    const idx = mappingKeys(lines, entry.start + 1, entry.end, entry.propIndent)[key];
    if (idx === undefined) return true;
    // A flow mapping is only left alone when it can't mention the table
    if (parseKey(lines[idx]).value !== '') return !lines[idx].includes(oldName);
    const end = blockEnd(lines, idx, entry.propIndent);
    const subIndent = childIndent(lines, idx, end);
    const keys = mappingKeys(lines, idx + 1, end, subIndent);
    const at = keys[oldName];
    if (at === undefined) return true;
    if (newName !== null) {
        const p = parseKey(lines[at]);
        lines[at] = `${p.prefix}${yamlScalar(newName)}:${p.value ? ` ${p.value}` : ''}${p.comment}`;
        return true;
    }
    lines.splice(at, blockEnd(lines, at, subIndent) - at);
    if (Object.keys(keys).length === 1) {
        lines.splice(idx, blockEnd(lines, idx, entry.propIndent) - idx);
    }
    return true;
}

/**
 * Rename (or, with newName null, remove) a table in every group's `tables` and every view's
 * `tables` and `positions`. A view left with no tables is removed, and `views:` once empty.
 * @returns {boolean} false if it can't be patched
 */
function editTableRefs(lines, oldName, newName) {
    const mentions = (from, to) => lines.slice(from, to).some(line => line.includes(oldName));
    for (const topKey of ['groups', 'views']) {
        const block = listEntries(lines, topKey);
        if (!block) continue;
        if (block.flow) {
            if (mentions(block.idx, block.end)) return false;
            continue;
        }
        let removed = 0;
        // Bottom-up, so removing lines leaves the entries above where they were
        for (const entry of [...block.entries].reverse()) {
            if (entry.value !== '' || entry.propIndent < 0) {
                if (mentions(entry.start, entry.end)) return false;
                continue;
            }
            const list = editNameList(lines, entry, 'tables', oldName, newName);
            if (!list) return false;
            if (topKey !== 'views') continue;
            entry.end = blockEnd(lines, entry.start, entry.indent);
            if (!editNameKey(lines, entry, 'positions', oldName, newName)) return false;
            if (list.emptied) {
                lines.splice(entry.start, blockEnd(lines, entry.start, entry.indent) - entry.start);
                removed++;
            }
        }
        if (removed > 0 && removed === block.entries.length) lines.splice(block.idx, 1);
    }
    return true;
}

/**
 * Append a table with one column to the end of the `tables:` block, indented like the last
 * table.
 * @param {string} text - YAML source
 * @param {string} tableName - New table key
 * @param {Object} column - Its column, e.g. {name: 'id', type: 'INTEGER', primary_key: true}
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function addTableYaml(text, tableName, column) {
    const { eol, lines } = split(text);
    const block = listEntries(lines, 'tables');
    const tables = listTables(lines);
    const model = tables[tables.length - 1];
    if (!model || model.propIndent < 0) return null;
    if (block.entries.some(entry => entry.name === tableName)) return null;
    const item = findColumns(lines, model.name)?.items.find(it => it.keyIndent >= 0);
    const dashIndent = item ? item.dashIndent : 2 * model.propIndent - model.indent;
    const keyIndent = item ? item.keyIndent : dashIndent + 2;
    const fields = Object.entries(column).map(
        ([key, value]) => `${key}: ${typeof value === 'string' ? yamlScalar(value) : value}`
    );
    lines.splice(
        block.end,
        0,
        `${pad(model.indent)}${yamlScalar(tableName)}:`,
        `${pad(model.propIndent)}columns:`,
        `${pad(dashIndent)}-${pad(keyIndent - dashIndent - 1)}${fields[0]}`,
        ...fields.slice(1).map(field => `${pad(keyIndent)}${field}`)
    );
    return lines.join(eol);
}

/**
 * Rename a table and every foreign key, group, view and view position that refers to it.
 * @param {string} text - YAML source
 * @param {string} oldName - Current table key
 * @param {string} newName - New table key
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function renameTableYaml(text, oldName, newName) {
    const { eol, lines } = split(text);
    const table = listTables(lines).find(t => t.name === oldName);
    if (!table || listEntries(lines, 'tables').entries.some(t => t.name === newName)) return null;
    const refs = foreignKeys(lines, oldName);
    if (!refs) return null;
    refs.filter(ref => fkTarget(lines, ref) === oldName).forEach(ref =>
        setValue(lines, ref.tableIdx, yamlScalar(newName))
    );
    const key = parseKey(lines[table.start]);
    lines[table.start] = `${key.prefix}${yamlScalar(newName)}:${key.comment}`;
    if (!editTableRefs(lines, oldName, newName)) return null;
    return lines.join(eol);
}

/**
 * Remove a table, the comment lines directly above it, and its entries in groups and views.
 * Refused (null) while another table's foreign key references it.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key to remove
 * @returns {string|null} Patched YAML, or null if it can't be patched or is referenced
 */
export function deleteTableYaml(text, tableName) {
    const { eol, lines } = split(text);
    if (!listTables(lines).some(t => t.name === tableName)) return null;
    const refs = foreignKeys(lines, tableName);
    if (!refs || refs.some(ref => ref.owner !== tableName && fkTarget(lines, ref) === tableName)) {
        return null;
    }
    if (!editTableRefs(lines, tableName, null)) return null;

    // Groups and views may come before the tables, so find the table again
    const table = listTables(lines).find(t => t.name === tableName);
    let start = table.start;
    while (
        start > 0 &&
        /^\s*#/.test(lines[start - 1]) &&
        indentOf(lines[start - 1]) === table.indent
    ) {
        start--;
    }
    lines.splice(start, table.end - start);
    // Don't leave a blank line after another, or straight after `tables:`
    const prev = lines[start - 1];
    if (lines[start]?.trim() === '' && (prev.trim() === '' || indentOf(prev) < table.indent)) {
        lines.splice(start, 1);
    }
    return lines.join(eol);
}

/**
 * Set or (with an empty description) remove a table's `description`. A new one is written as
 * the table's first key.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key
 * @param {string} description - New description; empty removes it
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function setTableDescriptionYaml(text, tableName, description) {
    const { eol, lines } = split(text);
    const table = listTables(lines).find(t => t.name === tableName);
    if (!table || table.propIndent < 0) return null;
    const idx = mappingKeys(lines, table.start + 1, table.end, table.propIndent).description;
    const end = idx === undefined ? idx : blockEnd(lines, idx, table.propIndent);
    const scalar = yamlScalar(description);

    if (!description) {
        if (idx !== undefined) lines.splice(idx, end - idx);
    } else if (idx === undefined) {
        lines.splice(table.start + 1, 0, `${pad(table.propIndent)}description: ${scalar}`);
    } else {
        // Replaces a multi-line (block scalar) value too
        const p = parseKey(lines[idx]);
        lines.splice(idx, end - idx, `${p.prefix}${p.rawKey}: ${scalar}${p.comment}`);
    }
    return lines.join(eol);
}

/**
 * The parsed-data side of renameTableYaml: rename a table, keeping key order, in its foreign
 * keys, groups and views. Edits `data` in place.
 * @param {Object} data - Parsed schema
 * @param {string} oldName - Current table key
 * @param {string} newName - New table key
 */
export function renameTableData(data, oldName, newName) {
    const renameKey = obj =>
        Object.fromEntries(Object.entries(obj).map(([k, v]) => [k === oldName ? newName : k, v]));
    const renameIn = list => list.map(name => (name === oldName ? newName : name));
    data.tables = renameKey(data.tables);
    Object.values(data.tables).forEach(table =>
        (table.columns || []).forEach(column => {
            if (column?.foreign_key?.table === oldName) column.foreign_key.table = newName;
        })
    );
    Object.values(data.groups || {}).forEach(group => {
        if (Array.isArray(group?.tables)) group.tables = renameIn(group.tables);
    });
    Object.values(data.views || {}).forEach(view => {
        if (Array.isArray(view?.tables)) view.tables = renameIn(view.tables);
        if (view?.positions) view.positions = renameKey(view.positions);
    });
}

/**
 * The parsed-data side of deleteTableYaml: remove a table and its group and view entries,
 * dropping views left with no tables. Edits `data` in place.
 * @param {Object} data - Parsed schema
 * @param {string} tableName - Table key to remove
 */
export function deleteTableData(data, tableName) {
    delete data.tables[tableName];
    Object.values(data.groups || {}).forEach(group => {
        if (Array.isArray(group?.tables)) group.tables = group.tables.filter(t => t !== tableName);
    });
    if (!data.views) return;
    let removed = false;
    Object.entries(data.views).forEach(([key, view]) => {
        if (view?.positions && tableName in view.positions) {
            delete view.positions[tableName];
            if (Object.keys(view.positions).length === 0) delete view.positions;
        }
        if (!Array.isArray(view?.tables) || !view.tables.includes(tableName)) return;
        view.tables = view.tables.filter(t => t !== tableName);
        if (view.tables.length === 0) {
            delete data.views[key];
            removed = true;
        }
    });
    if (removed && Object.keys(data.views).length === 0) delete data.views;
}
