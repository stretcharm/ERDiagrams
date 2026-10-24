// DBML (dbdiagram.io) converter for ER Diagram Viewer
// Converts between the app's schema object ({ tables, groups, ... }) and DBML text.
// Both directions return warnings describing anything dropped or altered.

import { tableForeignKeys, tableIndexes } from './utils.js?v=20261024-175-2';

const SIMPLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SIMPLE_TYPE = /^[\w$.]+(\([^)]*\))?(\[\])*$/;

// DBML relationship operator → YAML cardinality. `<` is handled by swapping sides so the
// FK always lands on the many side; export writes one-to-many as `>` for the same reason.
const OP_TO_CARDINALITY = {
    '>': 'many-to-one',
    '<': 'many-to-one',
    '-': 'one-to-one',
    '<>': 'many-to-many',
};

// Blocks that carry no information the viewer can use
const IGNORED_BLOCKS = new Set(['tablepartial']);

class DbmlError extends Error {}

export class DbmlConverter {
    /**
     * Convert a schema object to DBML text.
     * @param {Object} data - Parsed YAML data ({ description, enums, tables, groups, ... })
     * @returns {{ text: string, warnings: string[] }}
     */
    toDbml(data) {
        const lost = new Set();
        const oneToMany = [];
        const out = [];
        const refs = [];
        const tables = data.tables || {};

        if (data.settings) lost.add('settings');
        if (data.views) lost.add('views');

        // The schema description is the project's note (DBML needs a project name)
        if (data.description) {
            out.push('Project schema {', `    Note: ${this.str(data.description)}`, '}', '');
        }
        for (const [name, values] of Object.entries(data.enums || {})) {
            if (!Array.isArray(values)) continue;
            out.push(`enum ${this.ident(name)} {`, ...values.map(v => `    ${this.ident(v)}`));
            out.push('}', '');
        }

        for (const [tableName, table] of Object.entries(tables)) {
            if (table.view) lost.add('per-table view overrides');
            out.push(`Table ${this.ident(tableName)} {`);
            // DBML allows one `pk` column; a composite primary key goes in an indexes block
            const pkColumns = (table.columns || []).filter(c => c.primary_key);
            const compositePk = pkColumns.length > 1;
            for (const col of table.columns || []) {
                const settings = [];
                if (col.primary_key && !compositePk) settings.push('pk');
                if (col.unique) settings.push('unique');
                if (col.not_null && !col.primary_key) settings.push('not null');
                if (col.auto_increment) settings.push('increment');
                if (col.default !== undefined && col.default !== null) {
                    settings.push(`default: ${this.defaultValue(String(col.default))}`);
                }
                if (col.description) settings.push(`note: ${this.str(col.description)}`);
                const type = String(col.type || 'unknown');
                const typeText = SIMPLE_TYPE.test(type) ? type : this.ident(type, true);
                let line = `    ${this.ident(col.name)} ${typeText}`;
                if (settings.length) line += ` [${settings.join(', ')}]`;
                out.push(line);

                const fk = col.foreign_key;
                if (fk && fk.table) {
                    if (fk.cardinality === 'one-to-many')
                        oneToMany.push(`${tableName}.${col.name}`);
                    const target = fk.column || this.defaultTarget(tables[fk.table]?.columns)?.name;
                    refs.push(
                        `Ref: ${this.ident(tableName)}.${this.ident(col.name)} ${this.refOp(fk)} ` +
                            `${this.ident(fk.table)}.${this.ident(target || 'id')}` +
                            this.refSettings(fk)
                    );
                }
            }
            // Table-level (composite) foreign keys use DBML's table.(a, b) form
            const colList = names => `(${names.map(n => this.ident(n)).join(', ')})`;
            for (const fk of tableForeignKeys(table).filter(f => f.tableLevel && f.refTable)) {
                if (fk.cardinality === 'one-to-many') {
                    oneToMany.push(`${tableName}.(${fk.columns.join(', ')})`);
                }
                refs.push(
                    `Ref: ${this.ident(tableName)}.${colList(fk.columns)} ${this.refOp(fk)} ` +
                        `${this.ident(fk.refTable)}.${colList(fk.refColumns)}` +
                        this.refSettings(fk)
                );
            }
            const indexes = tableIndexes(table).map(ix => {
                const settings = [];
                if (ix.unique) settings.push('unique');
                if (ix.name) settings.push(`name: ${this.str(ix.name)}`);
                const cols =
                    ix.columns.length > 1 ? colList(ix.columns) : this.ident(ix.columns[0]);
                return `        ${cols}${settings.length ? ` [${settings.join(', ')}]` : ''}`;
            });
            if (compositePk) indexes.unshift(`        ${colList(pkColumns.map(c => c.name))} [pk]`);
            if (indexes.length) out.push('', '    indexes {', ...indexes, '    }');
            if (table.description) out.push('', `    Note: ${this.str(table.description)}`);
            out.push('}', '');
        }

        out.push(...refs);
        if (refs.length) out.push('');

        for (const [key, group] of Object.entries(data.groups || {})) {
            const head = `TableGroup ${this.ident(key)}`;
            out.push(group.color ? `${head} [color: ${group.color}] {` : `${head} {`);
            for (const t of group.tables || []) out.push(`    ${this.ident(t)}`);
            if (group.name && group.name !== key) out.push('', `    Note: ${this.str(group.name)}`);
            out.push('}', '');
        }

        const warnings = [];
        if (lost.size) warnings.push(`Not supported by DBML, omitted: ${[...lost].join(', ')}`);
        if (oneToMany.length) {
            warnings.push(
                `DBML refs keep the FK on the many side, so one-to-many was written as many-to-one: ${oneToMany.join(', ')}`
            );
        }
        return { text: out.join('\n').replace(/\n+$/, '\n'), warnings };
    }

    /**
     * DBML relationship operator for a foreign key's cardinality.
     * @param {{cardinality?: string}} fk
     * @returns {string}
     */
    refOp(fk) {
        return { 'one-to-one': '-', 'many-to-many': '<>' }[fk.cardinality] || '>';
    }

    /**
     * Ref settings (` [delete: …, update: …]`) for a foreign key's referential actions.
     * @param {{on_delete?: string, on_update?: string}} fk
     * @returns {string} Settings list with a leading space, or ''
     */
    refSettings(fk) {
        const rs = [];
        if (fk.on_delete) rs.push(`delete: ${String(fk.on_delete).toLowerCase()}`);
        if (fk.on_update) rs.push(`update: ${String(fk.on_update).toLowerCase()}`);
        return rs.length ? ` [${rs.join(', ')}]` : '';
    }

    /**
     * Quote an identifier if DBML wouldn't accept it bare.
     * @param {string} name
     * @param {boolean} [force] - Quote even if the name is simple
     * @returns {string}
     */
    ident(name, force = false) {
        const s = String(name);
        return !force && SIMPLE_NAME.test(s)
            ? s
            : `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    }

    /**
     * Single-quoted DBML string literal.
     * @param {string} value
     * @returns {string}
     */
    str(value) {
        return `'${String(value)
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'")
            .replace(/\r?\n/g, '\\n')}'`;
    }

    /**
     * Render a default: numbers/booleans bare, expressions in backticks, rest quoted.
     * @param {string} value
     * @returns {string}
     */
    defaultValue(value) {
        if (/^-?\d+(\.\d+)?$/.test(value) || /^(true|false|null)$/i.test(value)) return value;
        if (/\(.*\)|^current_\w+$/i.test(value)) return `\`${value}\``;
        return this.str(value);
    }

    /**
     * Column a reference points at: first PK, else `id`, else the first column.
     * @param {Object[]} columns
     * @returns {Object|undefined}
     */
    defaultTarget(columns = []) {
        return columns.find(c => c.primary_key) || columns.find(c => c.name === 'id') || columns[0];
    }

    /**
     * Parse DBML text into a schema object.
     * @param {string} text - DBML source
     * @returns {{ tables: Object, groups: Object, enums: Object, description?: string,
     *     errors: string[], warnings: string[] }} description joins the Project and
     *     sticky notes
     */
    parse(text) {
        const src = text.replace(/\r\n?/g, '\n');
        const s = { src, pos: 0 };
        const tables = Object.create(null);
        const aliases = Object.create(null);
        const refs = [];
        const groupDefs = [];
        const enums = {};
        const notes = [];
        const errors = [];
        const warnings = [];
        const ctx = { tables, aliases, refs, groupDefs, enums, notes, errors, warnings };

        // Comments are blanked (newlines kept) so line numbers stay correct
        try {
            s.src = this.stripComments(src);
        } catch (e) {
            if (!(e instanceof DbmlError)) throw e;
            errors.push(e.message);
            return { tables, groups: {}, enums, errors, warnings };
        }

        while ((this.skipWs(s), s.pos < s.src.length)) {
            const start = s.pos;
            try {
                this.parseStatement(s, ctx);
            } catch (e) {
                if (!(e instanceof DbmlError)) throw e;
                errors.push(`Line ${this.lineOf(s, start)}: ${e.message}`);
                this.skipLine(s, start);
            }
        }

        const placeholders = [];
        for (const [name, table] of Object.entries(tables)) {
            if (table.columns.length === 0) {
                table.columns.push({ name: 'id', type: 'INTEGER', primary_key: true });
                placeholders.push(name);
            }
        }
        if (placeholders.length) {
            warnings.push(
                `Tables without columns got a placeholder "id" column: ${placeholders.join(', ')}`
            );
        }

        for (const ref of refs) this.applyRef(ref, ctx);

        // A column type naming a schema-qualified enum (public.status) uses the enum's name
        for (const table of Object.values(tables)) {
            for (const col of table.columns) {
                const bare = col.type.split('.').pop();
                if (col.type.includes('.') && Object.hasOwn(enums, bare)) col.type = bare;
            }
        }

        const groups = {};
        for (const g of groupDefs) {
            const members = [];
            for (const raw of g.tables) {
                const name = aliases[raw] || raw;
                if (tables[name]) members.push(name);
                else warnings.push(`TableGroup "${g.key}" lists unknown table "${raw}"`);
            }
            groups[g.key] = { name: g.name || g.key, tables: members };
            if (g.color) groups[g.key].color = g.color;
        }

        const result = { tables, groups, enums, errors, warnings };
        if (notes.length) result.description = notes.join('\n\n');
        return result;
    }

    // ── Lexing helpers ────────────────────────────────────────────

    /**
     * Replace // and block comments with whitespace, leaving strings untouched.
     */
    stripComments(src) {
        let out = '';
        let i = 0;
        while (i < src.length) {
            const c = src[i];
            if (src.startsWith("'''", i)) {
                const end = src.indexOf("'''", i + 3);
                if (end < 0)
                    throw new DbmlError(`Line ${this.lineAt(src, i)}: unterminated ''' string`);
                out += src.slice(i, end + 3);
                i = end + 3;
            } else if (c === "'" || c === '"' || c === '`') {
                let j = i + 1;
                while (j < src.length && src[j] !== c && src[j] !== '\n') {
                    j += src[j] === '\\' && c !== '`' ? 2 : 1;
                }
                if (src[j] !== c) {
                    throw new DbmlError(`Line ${this.lineAt(src, i)}: unterminated string`);
                }
                out += src.slice(i, j + 1);
                i = j + 1;
            } else if (src.startsWith('//', i)) {
                while (i < src.length && src[i] !== '\n') i++;
            } else if (src.startsWith('/*', i)) {
                const end = src.indexOf('*/', i + 2);
                if (end < 0)
                    throw new DbmlError(`Line ${this.lineAt(src, i)}: unterminated /* comment`);
                out += src.slice(i, end + 2).replace(/[^\n]/g, ' ');
                i = end + 2;
            } else {
                out += c;
                i++;
            }
        }
        return out;
    }

    lineAt(src, pos) {
        return src.slice(0, pos).split('\n').length;
    }

    lineOf(s, pos) {
        return this.lineAt(s.src, pos);
    }

    skipWs(s) {
        while (s.pos < s.src.length && /\s/.test(s.src[s.pos])) s.pos++;
    }

    /** Skip ahead to the next line after a failed statement. */
    skipLine(s, start) {
        const nl = s.src.indexOf('\n', Math.max(s.pos, start));
        s.pos = nl < 0 ? s.src.length : nl + 1;
    }

    peek(s) {
        return s.src[s.pos];
    }

    expect(s, ch) {
        this.skipWs(s);
        if (s.src[s.pos] !== ch) {
            const found = s.pos < s.src.length ? `"${s.src[s.pos]}"` : 'end of input';
            throw new DbmlError(`expected "${ch}" but found ${found}`);
        }
        s.pos++;
    }

    /** Read a quoted string literal ('…', '''…''' or "…") and return its value. */
    readString(s) {
        const { src } = s;
        if (src.startsWith("'''", s.pos)) {
            const end = src.indexOf("'''", s.pos + 3);
            const body = src.slice(s.pos + 3, end);
            s.pos = end + 3;
            return body.replace(/^\n/, '').replace(/\n\s*$/, '');
        }
        const q = src[s.pos++];
        let out = '';
        while (src[s.pos] !== q) {
            let ch = src[s.pos++];
            if (ch === '\\') {
                ch = src[s.pos++];
                out += ch === 'n' ? '\n' : ch;
            } else {
                out += ch;
            }
        }
        s.pos++;
        return out;
    }

    /** Read one identifier part: "quoted" or bare word. */
    readIdentPart(s) {
        this.skipWs(s);
        const c = s.src[s.pos];
        if (c === '"') return this.readString(s);
        const m = /^[^\s.{}[\]()<>:,'"`=-]+/.exec(s.src.slice(s.pos, s.pos + 256));
        if (!m) {
            const found = s.pos < s.src.length ? `"${c}"` : 'end of input';
            throw new DbmlError(`expected a name but found ${found}`);
        }
        s.pos += m[0].length;
        return m[0];
    }

    /** Read a dotted name (schema.table.column) as an array of parts. */
    readDotted(s) {
        const parts = [this.readIdentPart(s)];
        while (s.src[s.pos] === '.') {
            s.pos++;
            parts.push(this.readIdentPart(s));
        }
        return parts;
    }

    /** Read a balanced [ ... ] block and return its comma-separated items, trimmed. */
    readBracket(s) {
        this.expect(s, '[');
        const items = [];
        let depth = 0;
        let cur = '';
        const { src } = s;
        for (;;) {
            if (s.pos >= src.length) throw new DbmlError('unterminated "[" settings list');
            const c = src[s.pos];
            if (c === "'" || c === '"' || c === '`') {
                const start = s.pos;
                if (c === '`') {
                    const end = src.indexOf('`', s.pos + 1);
                    s.pos = end + 1;
                } else {
                    this.readString(s);
                }
                cur += src.slice(start, s.pos);
                continue;
            }
            s.pos++;
            if (c === '(' || c === '[') depth++;
            else if (c === ')') depth--;
            else if (c === ']' && depth === 0) break;
            else if (c === ']') depth--;
            if (c === ',' && depth === 0) {
                items.push(cur.trim());
                cur = '';
            } else {
                cur += c;
            }
        }
        if (cur.trim()) items.push(cur.trim());
        return items;
    }

    /** Skip a balanced { ... } block, honouring strings. */
    skipBraces(s) {
        this.expect(s, '{');
        let depth = 1;
        const { src } = s;
        while (depth > 0) {
            if (s.pos >= src.length) throw new DbmlError('missing closing "}"');
            const c = src[s.pos];
            if (c === "'" || c === '"') {
                this.readString(s);
                continue;
            }
            if (c === '{') depth++;
            else if (c === '}') depth--;
            s.pos++;
        }
    }

    /** Strip the quotes from a setting value. */
    settingValue(raw) {
        const v = raw.trim();
        if (/^'''[\s\S]*'''$/.test(v)) return v.slice(3, -3).trim();
        if (/^'.*'$/s.test(v) || /^".*"$/s.test(v)) {
            return this.readString({ src: v, pos: 0 });
        }
        if (/^`.*`$/s.test(v)) return v.slice(1, -1);
        return v;
    }

    // ── Statements ────────────────────────────────────────────────

    parseStatement(s, ctx) {
        const keyword = this.readIdentPart(s);
        const kw = keyword.toLowerCase();
        if (kw === 'table') return this.parseTable(s, ctx);
        if (kw === 'ref') return this.parseRef(s, ctx);
        if (kw === 'tablegroup') return this.parseGroup(s, ctx);
        if (kw === 'enum') return this.parseEnum(s, ctx);
        if (kw === 'project') return this.parseProject(s, ctx);
        if (kw === 'note') return this.parseNote(s, ctx);
        if (IGNORED_BLOCKS.has(kw)) {
            this.skipWs(s);
            if (s.src[s.pos] !== '{') this.readDotted(s);
            this.skipWs(s);
            if (s.src[s.pos] === '[') this.readBracket(s);
            this.skipWs(s);
            if (s.src[s.pos] === ':') {
                s.pos++;
                this.skipWs(s);
                this.readString(s);
            } else {
                this.skipBraces(s);
            }
            return undefined;
        }
        throw new DbmlError(`unrecognised statement "${keyword}"`);
    }

    /**
     * Read an `enum name { value [note: '...'] ... }` block into ctx.enums (value notes are
     * not kept).
     */
    parseEnum(s, ctx) {
        const parts = this.readDotted(s);
        const name = parts[parts.length - 1];
        this.expect(s, '{');
        const values = [];
        for (;;) {
            this.skipWs(s);
            if (s.pos >= s.src.length)
                throw new DbmlError(`enum "${name}" is missing a closing "}"`);
            if (s.src[s.pos] === '}') {
                s.pos++;
                break;
            }
            values.push(this.readIdentPart(s));
            while (s.src[s.pos] === ' ' || s.src[s.pos] === '\t') s.pos++;
            if (s.src[s.pos] === '[') this.readBracket(s);
        }
        if (Object.hasOwn(ctx.enums, name))
            ctx.warnings.push(`enum "${name}" is defined more than once`);
        if (values.length) ctx.enums[name] = values;
        else ctx.warnings.push(`enum "${name}" has no values and was skipped`);
    }

    /**
     * Read a `Project name { key: value ... Note: '...' }` block; only its note is kept.
     */
    parseProject(s, ctx) {
        this.skipWs(s);
        if (s.src[s.pos] !== '{') this.readIdentPart(s);
        this.expect(s, '{');
        for (;;) {
            this.skipWs(s);
            if (s.pos >= s.src.length) throw new DbmlError('Project is missing a closing "}"');
            if (s.src[s.pos] === '}') {
                s.pos++;
                return;
            }
            const item = /^(\w+)\s*([:{])/.exec(s.src.slice(s.pos, s.pos + 64));
            if (!item) throw new DbmlError('expected a "name: value" setting in Project');
            s.pos += item[0].length - 1; // at the ":" or "{"
            if (item[1].toLowerCase() === 'note') {
                this.parseNote(s, ctx);
            } else if (s.src[s.pos] === '{') {
                this.skipBraces(s);
            } else {
                s.pos++;
                this.skipWs(s);
                if (s.src[s.pos] === "'" || s.src[s.pos] === '"') this.readString(s);
                else this.skipLine(s, s.pos);
            }
        }
    }

    /**
     * Read a note after its keyword: `Note: '...'`, `Note { '...' }` or a sticky note
     * `Note name [settings] { '...' }`, into ctx.notes.
     */
    parseNote(s, ctx) {
        const readNote = () => {
            this.skipWs(s);
            if (s.src[s.pos] !== "'" && s.src[s.pos] !== '"') {
                throw new DbmlError('expected a quoted note');
            }
            ctx.notes.push(this.readString(s));
        };
        this.skipWs(s);
        if (s.src[s.pos] === ':') {
            s.pos++;
            readNote();
            return;
        }
        if (s.src[s.pos] !== '{') this.readIdentPart(s);
        this.skipWs(s);
        if (s.src[s.pos] === '[') this.readBracket(s);
        this.expect(s, '{');
        readNote();
        this.expect(s, '}');
    }

    parseTable(s, ctx) {
        const parts = this.readDotted(s);
        const name = parts[parts.length - 1];
        this.skipWs(s);
        if (/^as\s/i.test(s.src.slice(s.pos, s.pos + 3))) {
            s.pos += 2;
            ctx.aliases[this.readIdentPart(s)] = name;
        }
        this.skipWs(s);
        if (s.src[s.pos] === '[') this.readBracket(s);
        this.expect(s, '{');
        if (ctx.tables[name]) ctx.warnings.push(`Table "${name}" is defined more than once`);
        const table = { columns: [] };
        ctx.tables[name] = table;

        for (;;) {
            this.skipWs(s);
            if (s.pos >= s.src.length)
                throw new DbmlError(`table "${name}" is missing a closing "}"`);
            if (s.src[s.pos] === '}') {
                s.pos++;
                return;
            }
            const start = s.pos;
            try {
                this.parseTableItem(s, ctx, name, table);
            } catch (e) {
                if (!(e instanceof DbmlError)) throw e;
                ctx.errors.push(`Line ${this.lineOf(s, start)}: ${e.message}`);
                this.skipLine(s, start);
            }
        }
    }

    parseTableItem(s, ctx, tableName, table) {
        const word = /^(\w+)\s*([:{])/.exec(s.src.slice(s.pos, s.pos + 64));
        if (word) {
            const kw = word[1].toLowerCase();
            if (kw === 'note') {
                s.pos += word[0].length;
                this.skipWs(s);
                table.description = this.readString(s);
                if (word[2] === '{') this.expect(s, '}');
                return;
            }
            if (word[2] === '{' && (kw === 'indexes' || kw === 'checks')) {
                s.pos += word[1].length;
                this.skipWs(s);
                const start = s.pos;
                this.skipBraces(s);
                if (kw === 'indexes') this.applyIndexes(s.src.slice(start, s.pos), table, ctx);
                return;
            }
        }

        const col = { name: this.readIdentPart(s), type: this.readType(s) };
        while (s.src[s.pos] === ' ' || s.src[s.pos] === '	') s.pos++;
        if (s.src[s.pos] === '[') {
            for (const item of this.readBracket(s)) {
                this.applyColumnSetting(item, col, tableName, ctx);
            }
        }
        table.columns.push(col);
    }

    /**
     * Read an indexes block: `(a, b) [pk]` marks a composite primary key and `a [pk]` a
     * single one; other entries go in the table's `indexes` list, keeping `unique` and
     * `name`. Expression indexes (`` `lower(a)` ``) are skipped with a warning.
     * @param {string} block - The block text, braces included
     * @param {Object} table - Table being parsed
     * @param {Object} ctx - Parse context
     */
    applyIndexes(block, table, ctx) {
        // The block's strings are balanced (skipBraces read them), so entries are read in place
        const s = { src: block.slice(1, -1), pos: 0 };
        while ((this.skipWs(s), s.pos < s.src.length)) {
            const start = s.pos;
            const entry = this.readIndexEntry(s);
            while (s.src[s.pos] === ' ' || s.src[s.pos] === '\t') s.pos++;
            if (!entry || (s.pos < s.src.length && s.src[s.pos] !== '\n')) {
                const end = s.src.indexOf('\n', start);
                const text = s.src.slice(start, end < 0 ? s.src.length : end).trim();
                ctx.warnings.push(`Index "${text}" skipped: expression indexes are not supported`);
                this.skipLine(s, start);
                continue;
            }
            const line = s.src.slice(start, s.pos).trim();
            const { names, settings } = entry;
            const keyOf = item => item.split(':')[0].trim().toLowerCase();
            if (settings.some(item => ['pk', 'primary key'].includes(keyOf(item)))) {
                for (const name of names) {
                    const col = table.columns.find(c => c.name === name);
                    if (col) col.primary_key = true;
                    else ctx.warnings.push(`Primary key index lists unknown column "${name}"`);
                }
                continue;
            }
            const unknown = names.find(name => !table.columns.some(c => c.name === name));
            if (unknown !== undefined) {
                ctx.warnings.push(`Index "${line}" skipped: unknown column "${unknown}"`);
                continue;
            }
            const index = { columns: names };
            if (settings.some(item => keyOf(item) === 'unique')) index.unique = true;
            const name = settings.find(item => keyOf(item) === 'name');
            if (name) index.name = this.settingValue(name.slice(name.indexOf(':') + 1));
            if (!table.indexes) table.indexes = [];
            table.indexes.push(index);
        }
    }

    /**
     * Read one indexes-block entry: a column, "quoted column" or (column list), then an
     * optional [settings] list.
     * @param {Object} s - Scanner over the block
     * @returns {{names: string[], settings: string[]}|null} null for an expression or
     *     anything else that isn't a column entry
     */
    readIndexEntry(s) {
        const column = () => {
            if (s.src[s.pos] === '"') return this.readString(s);
            const m = /^[^\s,()[\]`'"]+/.exec(s.src.slice(s.pos));
            if (!m) return null;
            s.pos += m[0].length;
            return m[0];
        };
        const names = [];
        if (s.src[s.pos] === '(') {
            s.pos++;
            for (;;) {
                this.skipWs(s);
                const name = column();
                if (name === null) return null;
                names.push(name);
                this.skipWs(s);
                const c = s.src[s.pos++];
                if (c === ')') break;
                if (c !== ',') return null;
            }
        } else {
            const name = column();
            if (name === null) return null;
            names.push(name);
        }
        while (s.src[s.pos] === ' ' || s.src[s.pos] === '\t') s.pos++;
        if (s.src[s.pos] !== '[') return { names, settings: [] };
        try {
            return { names, settings: this.readBracket(s) };
        } catch (e) {
            if (!(e instanceof DbmlError)) throw e;
            return null;
        }
    }

    readType(s) {
        this.skipWs(s);
        const { src } = s;
        if (src[s.pos] === '"') return this.readString(s);
        const start = s.pos;
        let depth = 0;
        while (s.pos < src.length) {
            const c = src[s.pos];
            if (c === '(') depth++;
            else if (c === ')') depth--;
            else if (depth === 0 && (/\s/.test(c) || c === '{' || c === '}')) break;
            else if (depth === 0 && c === '[' && src[s.pos + 1] !== ']') break;
            else if (c === '\n') break;
            s.pos++;
        }
        const type = src.slice(start, s.pos);
        if (!type) throw new DbmlError('column is missing a type');
        return type;
    }

    applyColumnSetting(item, col, tableName, ctx) {
        const colon = item.indexOf(':');
        const key = (colon < 0 ? item : item.slice(0, colon)).trim().toLowerCase();
        const value = colon < 0 ? '' : item.slice(colon + 1).trim();

        if (key === 'pk' || key === 'primary key') col.primary_key = true;
        else if (key === 'unique') col.unique = true;
        else if (key === 'not null') col.not_null = true;
        else if (key === 'null') delete col.not_null;
        else if (key === 'increment') col.auto_increment = true;
        else if (key === 'default') col.default = this.settingValue(value);
        else if (key === 'note') col.description = this.settingValue(value);
        else if (key === 'ref') {
            const m = /^(<>|<|>|-)\s*([\s\S]+)$/.exec(value);
            if (!m) throw new DbmlError(`invalid inline ref "${item}"`);
            const target = this.parseEndpoint(m[2]);
            ctx.refs.push({
                op: m[1],
                left: { table: tableName, columns: [col.name] },
                right: target,
                settings: {},
            });
        }
    }

    /**
     * Parse "table.col", "schema.table.col" or "table.(a, b)" into { table, columns }.
     */
    parseEndpoint(text) {
        const s = { src: text.trim(), pos: 0 };
        const ep = this.readEndpoint(s);
        this.skipWs(s);
        if (s.pos < s.src.length) throw new DbmlError(`unexpected "${s.src.slice(s.pos)}" in ref`);
        return ep;
    }

    parseRef(s, ctx) {
        this.skipWs(s);
        if (s.src[s.pos] !== ':' && s.src[s.pos] !== '{') this.readIdentPart(s); // optional name
        this.skipWs(s);
        if (s.src[s.pos] === ':') {
            s.pos++;
            this.parseRefBody(s, ctx);
            return;
        }
        this.expect(s, '{');
        for (;;) {
            this.skipWs(s);
            if (s.pos >= s.src.length) throw new DbmlError('Ref block is missing a closing "}"');
            if (s.src[s.pos] === '}') {
                s.pos++;
                return;
            }
            const start = s.pos;
            try {
                this.parseRefBody(s, ctx);
            } catch (e) {
                if (!(e instanceof DbmlError)) throw e;
                ctx.errors.push(`Line ${this.lineOf(s, start)}: ${e.message}`);
                this.skipLine(s, start);
            }
        }
    }

    /** Parse `left op right [settings]` on one line. */
    parseRefBody(s, ctx) {
        const left = this.readEndpoint(s);
        this.skipWs(s);
        const opMatch = /^(<>|<|>|-)/.exec(s.src.slice(s.pos, s.pos + 2));
        if (!opMatch) throw new DbmlError('expected a relationship operator (>, <, - or <>)');
        s.pos += opMatch[1].length;
        const right = this.readEndpoint(s);
        const settings = {};
        const save = s.pos;
        this.skipWs(s);
        if (s.src[s.pos] === '[') {
            for (const item of this.readBracket(s)) {
                const colon = item.indexOf(':');
                if (colon > 0) {
                    settings[item.slice(0, colon).trim().toLowerCase()] = item
                        .slice(colon + 1)
                        .trim();
                }
            }
        } else {
            s.pos = save;
        }
        ctx.refs.push({ op: opMatch[1], left, right, settings });
    }

    readEndpoint(s) {
        const parts = [this.readIdentPart(s)];
        while (s.src[s.pos] === '.') {
            s.pos++;
            if (s.src[s.pos] === '(') {
                const columns = [];
                do {
                    s.pos++;
                    columns.push(this.readIdentPart(s));
                    this.skipWs(s);
                } while (s.src[s.pos] === ',');
                if (s.src[s.pos] !== ')') throw new DbmlError('unbalanced "(" in ref');
                s.pos++;
                if (parts.length < 1 || !columns.length)
                    throw new DbmlError('invalid composite ref');
                return { table: parts[parts.length - 1], columns };
            }
            parts.push(this.readIdentPart(s));
        }
        if (parts.length < 2) throw new DbmlError(`ref "${parts.join('.')}" must be table.column`);
        return { table: parts[parts.length - 2], columns: [parts[parts.length - 1]] };
    }

    parseGroup(s, ctx) {
        const key = this.readIdentPart(s);
        this.skipWs(s);
        const group = { key, tables: [] };
        if (s.src[s.pos] === '[') {
            for (const item of this.readBracket(s)) {
                const m = /^color\s*:\s*(.+)$/i.exec(item);
                if (m) group.color = this.settingValue(m[1]);
            }
        }
        this.expect(s, '{');
        for (;;) {
            this.skipWs(s);
            if (s.pos >= s.src.length)
                throw new DbmlError(`TableGroup "${key}" is missing a closing "}"`);
            if (s.src[s.pos] === '}') {
                s.pos++;
                break;
            }
            const note = /^note\s*([:{])/i.exec(s.src.slice(s.pos, s.pos + 16));
            if (note) {
                s.pos += note[0].length;
                this.skipWs(s);
                group.name = this.readString(s);
                if (note[1] === '{') this.expect(s, '}');
                continue;
            }
            const parts = this.readDotted(s);
            group.tables.push(parts[parts.length - 1]);
        }
        ctx.groupDefs.push(group);
    }

    // ── Reference resolution ──────────────────────────────────────

    applyRef(ref, ctx) {
        const { tables, aliases, warnings } = ctx;
        const resolve = ep => aliases[ep.table] || ep.table;
        const label = `${ref.left.table}.${ref.left.columns.join(',')} ${ref.op} ${ref.right.table}.${ref.right.columns.join(',')}`;
        // `a < b` means a is the "one" side: the FK lives on b and points back at a
        if (ref.op === '<') [ref.left, ref.right] = [ref.right, ref.left];
        const leftName = resolve(ref.left);
        const rightName = resolve(ref.right);

        if (!tables[leftName] || !tables[rightName]) {
            const missing = !tables[leftName] ? ref.left.table : ref.right.table;
            warnings.push(`Ref ${label} skipped: unknown table "${missing}"`);
            return;
        }
        if (ref.left.columns.length !== ref.right.columns.length) {
            warnings.push(`Ref ${label} skipped: column counts differ`);
            return;
        }

        if (ref.left.columns.length > 1) {
            // Composite ref: one table-level foreign_keys entry
            const unknown =
                ref.left.columns.find(n => !tables[leftName].columns.some(c => c.name === n)) ||
                ref.right.columns.find(n => !tables[rightName].columns.some(c => c.name === n));
            if (unknown) {
                warnings.push(`Ref ${label} skipped: unknown column "${unknown}"`);
                return;
            }
            const entry = {
                columns: ref.left.columns,
                references: { table: rightName, columns: ref.right.columns },
                cardinality: OP_TO_CARDINALITY[ref.op],
            };
            if (ref.settings.delete) entry.on_delete = ref.settings.delete.toUpperCase();
            if (ref.settings.update) entry.on_update = ref.settings.update.toUpperCase();
            if (!tables[leftName].foreign_keys) tables[leftName].foreign_keys = [];
            tables[leftName].foreign_keys.push(entry);
            return;
        }

        ref.left.columns.forEach((colName, i) => {
            const col = tables[leftName].columns.find(c => c.name === colName);
            const targetName = ref.right.columns[i];
            const target = tables[rightName].columns.find(c => c.name === targetName);
            if (!col || !target) {
                warnings.push(
                    `Ref ${label} skipped: unknown column "${!col ? colName : targetName}"`
                );
                return;
            }
            if (col.foreign_key) {
                warnings.push(`Column ${leftName}.${colName} has several refs; keeping the last`);
            }
            col.foreign_key = {
                table: rightName,
                column: targetName,
                cardinality: OP_TO_CARDINALITY[ref.op],
            };
            if (ref.settings.delete) col.foreign_key.on_delete = ref.settings.delete.toUpperCase();
            if (ref.settings.update) col.foreign_key.on_update = ref.settings.update.toUpperCase();
        });
    }
}

export const dbmlConverter = new DbmlConverter();
