// Surgical edits to a schema's YAML text — add, rename and delete tables and columns, set column
// attributes and order, set table descriptions and foreign keys, add, rename, recolour and delete groups and move tables between
// them — so comments and formatting elsewhere survive. Each function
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
 * Items of the block list under the `key:` line at `keyIdx` of a table's mapping.
 * @returns {{end: number, items: Array<Object>}|null} null if it isn't a block list
 */
function blockListItems(lines, keyIdx, table) {
    const items = [];
    let dashIndent = -1;
    let last = keyIdx;
    for (let i = keyIdx + 1; i < table.end; i++) {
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
    });
    return { end: last + 1, items };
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

    const list = blockListItems(lines, colIdx, table);
    if (!list || list.items.length === 0) return null;
    list.items.forEach(item => {
        const nameIdx = item.keys.name;
        item.name = nameIdx === undefined ? null : unquote(parseKey(lines[nameIdx]).value);
    });
    return { table, end: list.end, items: list.items };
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

const formatValue = value => (typeof value === 'string' ? yamlScalar(value) : String(value));

/**
 * Lines for `key: value`, the value being a scalar or a mapping of scalars.
 */
function keyLines(key, value, indent, step) {
    const start = ' '.repeat(indent);
    if (value === null || typeof value !== 'object')
        return [`${start}${key}: ${formatValue(value)}`];
    return [
        `${start}${key}:`,
        ...Object.entries(value).map(
            ([k, v]) => `${start}${' '.repeat(step)}${k}: ${formatValue(v)}`
        ),
    ];
}

/**
 * Append a column to the end of a table's `columns:` list.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key under `tables:`
 * @param {{name: string, type: string}} column - New column, with any other column keys
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function addColumnYaml(text, tableName, column) {
    const { eol, lines } = split(text);
    const cols = findColumns(lines, tableName);
    const model = cols?.items[cols.items.length - 1];
    if (!model || model.keyIndent < 0) return null;
    const dash = `${' '.repeat(model.dashIndent)}-${' '.repeat(model.keyIndent - model.dashIndent - 1)}`;
    const step = cols.table.propIndent - cols.table.indent || 2;
    const { name, ...rest } = column;
    lines.splice(
        cols.end,
        0,
        `${dash}name: ${yamlScalar(name)}`,
        ...Object.entries(rest).flatMap(([key, value]) =>
            keyLines(key, value, model.keyIndent, step)
        )
    );
    return lines.join(eol);
}

/**
 * Set or remove a column's attributes. Values that aren't given are left as they are, and so
 * are the comments of every line that stays.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key under `tables:`
 * @param {string} columnName - Column to change
 * @param {Object} changes - Column keys and new values (a mapping for `foreign_key`); null removes
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function setColumnKeysYaml(text, tableName, columnName, changes) {
    const { eol, lines } = split(text);
    for (const [key, value] of Object.entries(changes)) {
        const item = findColumn(lines, tableName, columnName);
        if (!item || item.keyIndent < 0) return null;
        const step = item.table.propIndent - item.table.indent || 2;
        const idx = item.keys[key];

        if (idx === undefined) {
            if (value !== null)
                lines.splice(item.end, 0, ...keyLines(key, value, item.keyIndent, step));
            continue;
        }
        const end = blockEnd(lines, idx, item.keyIndent);
        const parsed = parseKey(lines[idx]);
        if (value === null) {
            // The item's first key holds its dash
            if (parsed.prefix.includes('-')) return null;
            lines.splice(idx, end - idx);
        } else if (typeof value !== 'object') {
            // Replaces a multi-line (block scalar) value too
            lines.splice(idx + 1, end - idx - 1);
            setValue(lines, idx, formatValue(value));
        } else if (parsed.value !== '') {
            setValue(
                lines,
                idx,
                formatFlowMap(Object.entries(value).map(([k, v]) => [k, formatValue(v)]))
            );
        } else if (!setMappingYaml(lines, idx, item.keyIndent, value, step)) {
            return null;
        }
    }
    return lines.join(eol);
}

/**
 * Make the block mapping under the `key:` line at `idx` hold exactly `values`, changing only the
 * lines that differ.
 */
function setMappingYaml(lines, idx, parentIndent, values, step) {
    let sub = childIndent(lines, idx, blockEnd(lines, idx, parentIndent));
    if (sub < 0) sub = parentIndent + step;
    const find = () => mappingKeys(lines, idx + 1, blockEnd(lines, idx, parentIndent), sub);
    for (const key of Object.keys(find())) {
        if (key in values) continue;
        const at = find()[key];
        lines.splice(at, blockEnd(lines, at, sub) - at);
    }
    for (const [key, value] of Object.entries(values)) {
        const at = find()[key];
        if (at === undefined) {
            const end = blockEnd(lines, idx, parentIndent);
            lines.splice(end, 0, `${' '.repeat(sub)}${key}: ${formatValue(value)}`);
        } else if (parseKey(lines[at]).value === '') {
            return false;
        } else if (unquote(parseKey(lines[at]).value) !== String(value)) {
            setValue(lines, at, formatValue(value));
        }
    }
    return true;
}

/**
 * Put a table's columns in a new order. Comment lines directly above a column move with it;
 * blank lines between columns stay where they are.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key under `tables:`
 * @param {string[]} names - Every column's name, in the new order
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function reorderColumnsYaml(text, tableName, names) {
    const { eol, lines } = split(text);
    const cols = findColumns(lines, tableName);
    if (!cols) return null;
    const current = cols.items.map(item => item.name);
    if (current.length !== names.length || !names.every(n => current.includes(n))) return null;
    if (names.every((name, i) => name === current[i])) return text;

    const starts = cols.items.map(item => commentsAbove(lines, item.start));
    const chunks = starts.map((start, i) => lines.slice(start, starts[i + 1] ?? cols.end));
    const gaps = chunks.map(chunk => {
        let blank = 0;
        while (chunk[chunk.length - 1].trim() === '') {
            chunk.pop();
            blank++;
        }
        return blank;
    });
    const reordered = names.flatMap((name, i) => [
        ...chunks[current.indexOf(name)],
        ...Array(gaps[i]).fill(''),
    ]);
    lines.splice(starts[0], cols.end - starts[0], ...reordered);
    return lines.join(eol);
}

/**
 * Renames to apply one after the other, going through temporary names where a new name is
 * still another column's old one (a swap).
 * @param {Array<{source: string|null, name: string}>} columns - Edited columns
 * @returns {Array<[string, string]>} [from, to] pairs
 */
function columnRenames(columns) {
    const renamed = columns.filter(c => c.source !== null && c.source !== c.name);
    const olds = new Set(renamed.map(c => c.source));
    if (!renamed.some(c => olds.has(c.name))) return renamed.map(c => [c.source, c.name]);
    return [
        ...renamed.map((c, i) => [c.source, `__renaming_${i}`]),
        ...renamed.map((c, i) => [`__renaming_${i}`, c.name]),
    ];
}

/**
 * Apply an edited column list to a table's YAML: deletions, renames (with everything that refers
 * to the column), attribute changes, new columns and order.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key under `tables:`
 * @param {string[]} oldNames - The table's column names before the edit
 * @param {Array<{source: string|null, name: string, changes: Object}>} columns - Columns in their
 *     new order; `source` is the old name (null for a new column) and `changes` the changed
 *     attributes, null meaning removed
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function editColumnsYaml(text, tableName, oldNames, columns) {
    const kept = new Set(columns.map(c => c.source));
    const steps = [
        // Added first, so a table whose columns are all replaced is never left with none
        ...columns
            .filter(c => c.source === null)
            .map(
                (c, i) => t => addColumnYaml(t, tableName, { name: `__adding_${i}`, ...c.changes })
            ),
        ...oldNames.filter(n => !kept.has(n)).map(n => t => deleteColumnYaml(t, tableName, n)),
        ...columnRenames(columns).map(
            ([from, to]) =>
                t =>
                    renameColumnYaml(t, tableName, from, to)
        ),
        ...columns
            .filter(c => c.source === null)
            .map((c, i) => t => renameColumnYaml(t, tableName, `__adding_${i}`, c.name)),
        ...columns
            .filter(c => c.source !== null)
            .map(c => t => setColumnKeysYaml(t, tableName, c.name, c.changes)),
        t =>
            reorderColumnsYaml(
                t,
                tableName,
                columns.map(c => c.name)
            ),
    ];
    return steps.reduce((t, step) => t && step(t), text);
}

/**
 * The parsed-data side of editColumnsYaml. Edits `data` in place.
 * @param {Object} data - Parsed schema
 * @param {string} tableName - Table key
 * @param {Array<{source: string|null, name: string, changes: Object}>} columns
 */
export function editColumnsData(data, tableName, columns) {
    const kept = new Set(columns.map(c => c.source));
    const table = data.tables[tableName];
    table.columns = table.columns.filter(c => kept.has(c.name));
    columnRenames(columns).forEach(([from, to]) => renameColumnData(data, tableName, from, to));
    const byName = new Map(table.columns.map(c => [c.name, c]));
    table.columns = columns.map(({ source, name, changes }) => {
        const column = source === null ? { name } : byName.get(name);
        Object.entries(changes).forEach(([key, value]) => {
            if (value === null) delete column[key];
            else column[key] = value;
        });
        return column;
    });
}

/**
 * Remove a column (its whole list item) from a table. Refused (null) while a composite foreign
 * key lists it, in its own table or as a referenced column.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key under `tables:`
 * @param {string} columnName - Column to remove
 * @returns {string|null} Patched YAML, or null if it can't be patched or is in use
 */
export function deleteColumnYaml(text, tableName, columnName) {
    const { eol, lines } = split(text);
    const item = findColumn(lines, tableName, columnName);
    if (!item) return null;
    const composite = compositeForeignKeys(lines, columnName);
    if (!composite) return null;
    for (const fk of composite) {
        const lists = [];
        if (fk.owner === tableName) lists.push(readNameList(lines, fk.columnsIdx));
        if (fk.ref.table === tableName) {
            const pair = fk.ref.pairs?.find(([key]) => key === 'columns');
            lists.push(
                fk.ref.pairs
                    ? pair && flowListItems(pair[1])?.map(unquote)
                    : readNameList(lines, fk.ref.columnsIdx)
            );
        }
        if (lists.some(list => !list || list.includes(columnName))) return null;
    }
    const indexes = indexEntries(lines, tableName, columnName);
    if (!indexes || indexes.some(entry => entry.names.includes(columnName))) return null;
    lines.splice(item.start, item.end - item.start);
    return lines.join(eol);
}

/**
 * Rename a column and every foreign key that names it, composite ones included, and the
 * column in its table's indexes.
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

    // Composite FKs: the table's own `columns` lists, and `references.columns` pointing here
    const composite = compositeForeignKeys(lines, oldName);
    if (!composite) return null;
    for (const fk of composite) {
        if (fk.owner === tableName && !renameInNameList(lines, fk.columnsIdx, oldName, newName)) {
            return null;
        }
        if (fk.ref.table !== tableName) continue;
        if (fk.ref.pairs) {
            const pair = fk.ref.pairs.find(([key]) => key === 'columns');
            const renamed = pair && renameInFlowList(pair[1], oldName, newName);
            if (!renamed) return null;
            pair[1] = renamed;
            setValue(lines, fk.ref.flowIdx, formatFlowMap(fk.ref.pairs));
        } else if (!renameInNameList(lines, fk.ref.columnsIdx, oldName, newName)) {
            return null;
        }
    }
    if (!renameInIndexes(lines, tableName, oldName, newName)) return null;
    return lines.join(eol);
}

/**
 * A table's readable `indexes` entries, written as block mappings (`- columns: [a, b]`) or
 * one-line flow mappings (`- { columns: [a, b] }`), each with the column names it lists.
 * @param {string[]} lines - YAML lines
 * @param {string} tableName - Table key under `tables:`
 * @param {string} name - Column name the caller is looking for
 * @returns {Array<{names: string[], columnsIdx?: number, start?: number, m?: Array,
 *     pairs?: Array}>|null} null if a part that can't be read names the column
 */
function indexEntries(lines, tableName, name) {
    const table = listTables(lines).find(t => t.name === tableName);
    const idx = mappingKeys(lines, table.start + 1, table.end, table.propIndent).indexes;
    if (idx === undefined) return [];
    // The name as a whole word, so renaming `id` isn't stopped by `user_id`
    const word = new RegExp(`(?<!\\w)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`);
    const mentions = (from, to) => lines.slice(from, to).some(line => word.test(line));
    const list = parseKey(lines[idx]).value === '' ? blockListItems(lines, idx, table) : null;
    if (!list) return mentions(idx, blockEnd(lines, idx, table.propIndent)) ? null : [];
    const entries = [];
    for (const item of list.items) {
        if (item.keys.columns !== undefined) {
            const names = readNameList(lines, item.keys.columns);
            if (names) entries.push({ names, columnsIdx: item.keys.columns });
            else if (mentions(item.start, item.end)) return null;
            continue;
        }
        const m = lines[item.start].match(/^(\s*-\s+)(\{.*\})(\s+#.*)?$/);
        const pairs = m && parseFlowMap(m[2]);
        const pair = pairs?.find(([key]) => key === 'columns');
        const names = pair && flowListItems(pair[1])?.map(unquote);
        if (names) entries.push({ names, start: item.start, m, pairs });
        else if (mentions(item.start, item.end)) return null;
    }
    return entries;
}

/**
 * Rename a column in its table's `indexes` entries. Edits `lines` in place, without
 * changing the line count.
 * @returns {boolean} false if it can't be patched
 */
function renameInIndexes(lines, tableName, oldName, newName) {
    const entries = indexEntries(lines, tableName, oldName);
    if (!entries) return false;
    for (const entry of entries.filter(e => e.names.includes(oldName))) {
        if (entry.columnsIdx !== undefined) {
            if (!renameInNameList(lines, entry.columnsIdx, oldName, newName)) return false;
            continue;
        }
        const pair = entry.pairs.find(([key]) => key === 'columns');
        pair[1] = renameInFlowList(pair[1], oldName, newName);
        lines[entry.start] = `${entry.m[1]}${formatFlowMap(entry.pairs)}${entry.m[3] || ''}`;
    }
    return true;
}

/**
 * The parsed-data side of renameColumnYaml: rename a column and every foreign key that names
 * it, composite ones included, and the column in its table's indexes. Edits `data` in place.
 * @param {Object} data - Parsed schema
 * @param {string} tableName - Table holding the column
 * @param {string} oldName - Current column name
 * @param {string} newName - New column name
 */
export function renameColumnData(data, tableName, oldName, newName) {
    const renameIn = list => list.map(name => (name === oldName ? newName : name));
    const column = (data.tables[tableName].columns || []).find(c => c?.name === oldName);
    if (column) column.name = newName;
    const indexes = data.tables[tableName].indexes;
    (Array.isArray(indexes) ? indexes : []).forEach(ix => {
        if (Array.isArray(ix?.columns)) ix.columns = renameIn(ix.columns);
    });
    Object.entries(data.tables).forEach(([name, table]) => {
        (table?.columns || []).forEach(col => {
            const fk = col?.foreign_key;
            if (fk?.table === tableName && fk.column === oldName) fk.column = newName;
        });
        (Array.isArray(table?.foreign_keys) ? table.foreign_keys : []).forEach(fk => {
            if (name === tableName && Array.isArray(fk?.columns)) fk.columns = renameIn(fk.columns);
            const ref = fk?.references;
            if (ref?.table === tableName && Array.isArray(ref.columns)) {
                ref.columns = renameIn(ref.columns);
            }
        });
    });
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
 * Split a one-line flow mapping, `{ table: x, columns: [a, b] }`, into [key, raw value] pairs.
 * @param {string} value - Flow mapping text
 * @returns {Array<[string, string]>|null} null if it isn't a simple flow mapping
 */
function parseFlowMap(value) {
    if (!/^\{.*\}$/.test(value)) return null;
    const parts = [];
    let depth = 0;
    let quote = null;
    let current = '';
    for (const ch of value.slice(1, -1)) {
        if (quote) {
            if (ch === quote) quote = null;
        } else if (ch === "'" || ch === '"') {
            quote = ch;
        } else if (ch === '[' || ch === '{') {
            depth++;
        } else if (ch === ']' || ch === '}') {
            depth--;
        } else if (ch === ',' && depth === 0) {
            parts.push(current);
            current = '';
            continue;
        }
        current += ch;
    }
    if (current.trim()) parts.push(current);
    const pairs = parts.map(part => part.trim().match(/^([\w-]+)\s*:\s*(.*)$/));
    return pairs.every(Boolean) ? pairs.map(m => [m[1], m[2].trim()]) : null;
}

const formatFlowMap = pairs => `{ ${pairs.map(([key, value]) => `${key}: ${value}`).join(', ')} }`;

/**
 * Raw items of a flat flow list, `[a, 'b c']`.
 * @returns {string[]|null} null if it isn't a flat flow list
 */
function flowListItems(value) {
    if (!/^\[.*\]$/.test(value) || /[[\]{}]/.test(value.slice(1, -1))) return null;
    return [...value.slice(1, -1).matchAll(FLOW_ITEM)].map(m => m[1].trim());
}

/**
 * Rename a name in a flat flow list.
 * @returns {string|null} The new list text, or null if it isn't a flat flow list
 */
function renameInFlowList(value, oldName, newName) {
    const items = flowListItems(value);
    if (!items) return null;
    const renamed = items.map(raw => (unquote(raw) === oldName ? yamlScalar(newName) : raw));
    return `[${renamed.join(', ')}]`;
}

/**
 * The block-style list of scalars under the `key:` line at `idx`, indented or with its dashes
 * level with the key (`tables:\n- a`).
 * @returns {Array<{idx: number, m: Array}>|null} Its items, or null if one isn't a plain scalar
 */
function blockNameItems(lines, idx) {
    const items = [];
    const indent = parseKey(lines[idx]).prefix.length;
    let itemIndent = null;
    for (let i = idx + 1; i < lines.length; i++) {
        if (!isContent(lines[i])) continue;
        const at = indentOf(lines[i]);
        if (itemIndent === null) itemIndent = at;
        const levelDash = itemIndent === indent && /^-(\s|$)/.test(lines[i].trim());
        if (at < indent || (at === indent && !levelDash)) break;
        const m = lines[i].match(LIST_ITEM);
        if (!m) return null;
        items.push({ idx: i, m });
    }
    return items;
}

/**
 * Names in the list held by the `key:` line at `idx`, written flow- or block-style.
 * @returns {string[]|null} null if it can't be read
 */
function readNameList(lines, idx) {
    const { value } = parseKey(lines[idx]);
    if (value !== '') return flowListItems(value)?.map(unquote) || null;
    return blockNameItems(lines, idx)?.map(({ m }) => unquote(m[2])) || null;
}

/**
 * Rename a name in the list held by the `key:` line at `idx`, written flow- or block-style.
 * Edits `lines` in place, without changing the line count.
 * @returns {boolean} false if it can't be patched
 */
function renameInNameList(lines, idx, oldName, newName) {
    const { value } = parseKey(lines[idx]);
    if (value !== '') {
        const renamed = renameInFlowList(value, oldName, newName);
        if (renamed === null) return false;
        setValue(lines, idx, renamed);
        return true;
    }
    const items = blockNameItems(lines, idx);
    if (!items) return false;
    items
        .filter(({ m }) => unquote(m[2]) === oldName)
        .forEach(({ idx: i, m }) => {
            lines[i] = `${m[1]}${yamlScalar(newName)}${m[3] || ''}`;
        });
    return true;
}

/**
 * Every table-level (composite) `foreign_keys` entry with a readable `columns` key and
 * `references` mapping (block, or a one-line flow mapping), by the table holding it.
 * @param {string[]} lines - YAML lines
 * @param {string} name - Table or column name the caller is looking for
 * @returns {Array<{owner: string, columnsIdx: number, ref: {table: string, tableIdx?: number,
 *     columnsIdx?: number, flowIdx?: number, pairs?: Array}}>|null} null if a part that can't be
 *     read mentions `name`
 */
function compositeForeignKeys(lines, name) {
    const result = [];
    const mentions = (from, to) => lines.slice(from, to).some(line => line.includes(name));
    for (const table of listTables(lines)) {
        if (table.propIndent < 0) continue;
        const idx = mappingKeys(lines, table.start + 1, table.end, table.propIndent).foreign_keys;
        if (idx === undefined) continue;
        const end = blockEnd(lines, idx, table.propIndent);
        const list = parseKey(lines[idx]).value === '' ? blockListItems(lines, idx, table) : null;
        if (!list) {
            if (mentions(idx, end)) return null;
            continue;
        }
        for (const item of list.items) {
            const { columns, references } = item.keys;
            const unreadable = () => mentions(item.start, item.end);
            if (columns === undefined || references === undefined) {
                if (unreadable()) return null;
                continue;
            }
            const refValue = parseKey(lines[references]).value;
            let ref = null;
            if (refValue === '') {
                const refEnd = blockEnd(lines, references, item.keyIndent);
                const sub = childIndent(lines, references, refEnd);
                const keys = mappingKeys(lines, references + 1, refEnd, sub);
                if (keys.table !== undefined && keys.columns !== undefined) {
                    const refTable = unquote(parseKey(lines[keys.table]).value);
                    ref = { table: refTable, tableIdx: keys.table, columnsIdx: keys.columns };
                }
            } else {
                const pairs = parseFlowMap(refValue);
                const tablePair = pairs?.find(([key]) => key === 'table');
                if (tablePair) ref = { table: unquote(tablePair[1]), flowIdx: references, pairs };
            }
            if (!ref) {
                if (unreadable()) return null;
                continue;
            }
            result.push({ owner: table.name, columnsIdx: columns, ref });
        }
    }
    return result;
}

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
        const items = flowListItems(value);
        if (!items) return null;
        const next = items.flatMap(raw => {
            if (unquote(raw) !== oldName) return [raw];
            return newName === null ? [] : [yamlScalar(newName)];
        });
        setValue(lines, idx, `[${next.join(', ')}]`);
        return { emptied: items.length > 0 && next.length === 0 };
    }
    if (value !== '') return null;

    const items = blockNameItems(lines, idx);
    if (!items) return null;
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
    const composite = compositeForeignKeys(lines, oldName);
    if (!composite) return null;
    composite
        .filter(fk => fk.ref.table === oldName)
        .forEach(({ ref }) => {
            if (!ref.pairs) {
                setValue(lines, ref.tableIdx, yamlScalar(newName));
                return;
            }
            ref.pairs.find(([k]) => k === 'table')[1] = yamlScalar(newName);
            setValue(lines, ref.flowIdx, formatFlowMap(ref.pairs));
        });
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
    const composite = compositeForeignKeys(lines, tableName);
    if (!composite || composite.some(fk => fk.owner !== tableName && fk.ref.table === tableName)) {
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
    Object.values(data.tables).forEach(table => {
        (table.columns || []).forEach(column => {
            if (column?.foreign_key?.table === oldName) column.foreign_key.table = newName;
        });
        (Array.isArray(table.foreign_keys) ? table.foreign_keys : []).forEach(fk => {
            if (fk?.references?.table === oldName) fk.references.table = newName;
        });
    });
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

// Start of the comment lines directly above line `idx`, at its indent
function commentsAbove(lines, idx) {
    let start = idx;
    while (
        start > 0 &&
        /^\s*#/.test(lines[start - 1]) &&
        indentOf(lines[start - 1]) === indentOf(lines[idx])
    ) {
        start--;
    }
    return start;
}

// After lines were removed at `start`, don't leave a blank line first, after another, or
// straight after a key less indented than `indent`
function dropExtraBlank(lines, start, indent) {
    const prev = lines[start - 1];
    if (
        lines[start]?.trim() === '' &&
        (prev === undefined || prev.trim() === '' || indentOf(prev) < indent)
    ) {
        lines.splice(start, 1);
    }
}

// A block-style group under the top-level `groups:` key
function findGroup(lines, groupKey) {
    const block = listEntries(lines, 'groups');
    if (!block || block.flow) return null;
    const entry = block.entries.find(e => e.name === groupKey);
    return entry && entry.value === '' && entry.propIndent >= 0 ? entry : null;
}

/**
 * Append a group to the end of `groups:`, indented like the last group, with its tables as a
 * block list if that group's are, else as `[a, b]`. Without a `groups:` key one is written
 * before `tables:` (and before any comment above `tables:` that doesn't start the file).
 * @param {string} text - YAML source
 * @param {string} groupKey - New group key
 * @param {{name: string, color?: string, tables: string[]}} group - Its name, colour and tables
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function addGroupYaml(text, groupKey, group) {
    const { eol, lines } = split(text);
    const block = listEntries(lines, 'groups');
    if (block?.flow || block?.entries.some(e => e.name === groupKey)) return null;
    const lastGroup = block?.entries.filter(e => e.value === '' && e.propIndent >= 0).pop();
    const model = lastGroup || listTables(lines)[0];
    if (!model || model.propIndent < 0) return null;

    const p = pad(model.propIndent);
    const out = [
        `${pad(model.indent)}${yamlScalar(groupKey)}:`,
        `${p}name: ${yamlScalar(group.name)}`,
    ];
    if (group.color) out.push(`${p}color: ${yamlScalar(group.color)}`);
    const listIdx = lastGroup
        ? mappingKeys(lines, model.start + 1, model.end, model.propIndent).tables
        : undefined;
    const modelItems =
        listIdx !== undefined && parseKey(lines[listIdx]).value === ''
            ? blockNameItems(lines, listIdx)
            : null;
    const scalars = group.tables.map(yamlScalar);
    if (modelItems?.length > 0 && scalars.length > 0) {
        out.push(`${p}tables:`, ...scalars.map(s => `${modelItems[0].m[1]}${s}`));
    } else {
        out.push(`${p}tables: [${scalars.join(', ')}]`);
    }

    if (block) {
        // Separate it by a blank line if the last group is
        const above = lastGroup ? commentsAbove(lines, lastGroup.start) : 0;
        if (above > block.idx + 1 && lines[above - 1].trim() === '') out.unshift('');
        lines.splice(block.end, 0, ...out);
    } else {
        const tablesIdx = listEntries(lines, 'tables').idx;
        const above = commentsAbove(lines, tablesIdx);
        lines.splice(above > 0 ? above : tablesIdx, 0, 'groups:', ...out, '');
    }
    return lines.join(eol);
}

// Set a group's `key`, keeping its comment; a new key goes after `afterKey`, else first
function setGroupKey(text, groupKey, key, value, afterKey) {
    const { eol, lines } = split(text);
    const entry = findGroup(lines, groupKey);
    if (!entry) return null;
    const keys = mappingKeys(lines, entry.start + 1, entry.end, entry.propIndent);
    const scalar = yamlScalar(value);
    const idx = keys[key];
    if (idx !== undefined) {
        // Replaces a multi-line value too
        const p = parseKey(lines[idx]);
        const end = blockEnd(lines, idx, entry.propIndent);
        lines.splice(idx, end - idx, `${p.prefix}${p.rawKey}: ${scalar}${p.comment}`);
    } else {
        const after = keys[afterKey];
        const at = after === undefined ? entry.start + 1 : blockEnd(lines, after, entry.propIndent);
        lines.splice(at, 0, `${pad(entry.propIndent)}${key}: ${scalar}`);
    }
    return lines.join(eol);
}

/**
 * Set a group's display `name` (its key is unchanged).
 * @param {string} text - YAML source
 * @param {string} groupKey - Group key under `groups:`
 * @param {string} name - New display name
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function setGroupNameYaml(text, groupKey, name) {
    return setGroupKey(text, groupKey, 'name', name, null);
}

/**
 * Set a group's `color`; a new one is written after its `name`.
 * @param {string} text - YAML source
 * @param {string} groupKey - Group key under `groups:`
 * @param {string} color - CSS colour, e.g. '#4a9eff'
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function setGroupColorYaml(text, groupKey, color) {
    return setGroupKey(text, groupKey, 'color', color, 'name');
}

/**
 * Remove a group and the comment lines directly above it; its tables stay, ungrouped.
 * Removing the last group removes the `groups:` key too.
 * @param {string} text - YAML source
 * @param {string} groupKey - Group key to remove
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function deleteGroupYaml(text, groupKey) {
    const { eol, lines } = split(text);
    const block = listEntries(lines, 'groups');
    const entry = block && !block.flow && block.entries.find(e => e.name === groupKey);
    if (!entry) return null;
    const [start, end, indent] =
        block.entries.length === 1
            ? [block.idx, block.end, 0]
            : [commentsAbove(lines, entry.start), entry.end, entry.indent];
    lines.splice(start, end - start);
    dropExtraBlank(lines, start, indent);
    return lines.join(eol);
}

/**
 * Take a table out of every group's `tables` and, unless groupKey is null, append it to that
 * group's. A list left empty is written `[]`.
 * @param {string} text - YAML source
 * @param {string} tableName - Table key
 * @param {string|null} groupKey - Group to move it into; null just ungroups it
 * @returns {string|null} Patched YAML, or null if it can't be patched
 */
export function moveTableToGroupYaml(text, tableName, groupKey) {
    const { eol, lines } = split(text);
    const block = listEntries(lines, 'groups');
    if (!block) return groupKey === null ? text : null;
    if (block.flow) return null;
    const mentions = entry => lines.slice(entry.start, entry.end).some(l => l.includes(tableName));
    // Bottom-up, so removing lines leaves the entries above where they were
    for (const entry of [...block.entries].reverse()) {
        if (entry.value !== '' || entry.propIndent < 0) {
            if (mentions(entry)) return null;
            continue;
        }
        if (!editNameList(lines, entry, 'tables', tableName, null)) return null;
    }
    if (groupKey === null) return lines.join(eol);

    const entry = findGroup(lines, groupKey);
    const idx = entry
        ? mappingKeys(lines, entry.start + 1, entry.end, entry.propIndent).tables
        : undefined;
    if (idx === undefined) return null;
    const { value } = parseKey(lines[idx]);
    let items = null;
    if (value === '') items = blockNameItems(lines, idx);
    else if (value.startsWith('[')) items = flowListItems(value);
    if (!items) return null;
    const scalar = yamlScalar(tableName);
    if (value === '' && items.length > 0) {
        lines.splice(items[items.length - 1].idx + 1, 0, `${items[0].m[1]}${scalar}`);
    } else {
        setValue(lines, idx, `[${[...items, scalar].join(', ')}]`);
    }
    return lines.join(eol);
}

/**
 * The parsed-data side of addGroupYaml: add a group, creating `groups` just before `tables`
 * if there is none. Edits `data` in place.
 * @param {Object} data - Parsed schema
 * @param {string} groupKey - New group key
 * @param {{name: string, color?: string, tables: string[]}} group - The group
 */
export function addGroupData(data, groupKey, group) {
    const entry = { name: group.name };
    if (group.color) entry.color = group.color;
    entry.tables = [...group.tables];
    if ('groups' in data) {
        data.groups = { ...data.groups, [groupKey]: entry };
        return;
    }
    const keys = Object.entries(data);
    keys.splice(
        keys.findIndex(([key]) => key === 'tables'),
        0,
        ['groups', { [groupKey]: entry }]
    );
    Object.keys(data).forEach(key => delete data[key]);
    Object.assign(data, Object.fromEntries(keys));
}

/**
 * The parsed-data side of setGroupNameYaml. Edits `data` in place.
 * @param {Object} data - Parsed schema
 * @param {string} groupKey - Group key
 * @param {string} name - New display name
 */
export function setGroupNameData(data, groupKey, name) {
    const group = data.groups[groupKey];
    if ('name' in group) group.name = name;
    else data.groups[groupKey] = { name, ...group };
}

/**
 * The parsed-data side of setGroupColorYaml: a new colour goes after the name. Edits `data`
 * in place.
 * @param {Object} data - Parsed schema
 * @param {string} groupKey - Group key
 * @param {string} color - CSS colour
 */
export function setGroupColorData(data, groupKey, color) {
    const group = data.groups[groupKey];
    if ('color' in group) {
        group.color = color;
        return;
    }
    const entries = Object.entries(group);
    entries.splice(entries.findIndex(([key]) => key === 'name') + 1, 0, ['color', color]);
    data.groups[groupKey] = Object.fromEntries(entries);
}

/**
 * The parsed-data side of deleteGroupYaml: remove a group, and `groups` once empty. Edits
 * `data` in place.
 * @param {Object} data - Parsed schema
 * @param {string} groupKey - Group key to remove
 */
export function deleteGroupData(data, groupKey) {
    delete data.groups[groupKey];
    if (Object.keys(data.groups).length === 0) delete data.groups;
}

/**
 * The parsed-data side of moveTableToGroupYaml. Edits `data` in place.
 * @param {Object} data - Parsed schema
 * @param {string} tableName - Table key
 * @param {string|null} groupKey - Group to move it into; null just ungroups it
 */
export function moveTableToGroupData(data, tableName, groupKey) {
    Object.values(data.groups || {}).forEach(group => {
        if (Array.isArray(group?.tables)) group.tables = group.tables.filter(t => t !== tableName);
    });
    if (groupKey !== null) data.groups[groupKey].tables.push(tableName);
}
