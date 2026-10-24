// Mermaid erDiagram converter for ER Diagram Viewer
// Converts between the app's schema object ({ tables, groups, ... }) and
// Mermaid erDiagram text. Mermaid can't represent everything in the schema,
// so both directions return warnings describing what was dropped or altered.

import { tableForeignKeys } from './utils.js?v=20261024-175-2';

const SIMPLE_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

// Cardinality tokens: symbol markers plus Mermaid's word/numeric aliases
const CARD = String.raw`\|o|\|\||\}o|\}\||o\||o\{|\|\{|only one|zero or one|one or zero|one or more|one or many|zero or more|zero or many|many\([01]\)|[01]\+|1`;
const RELATIONSHIP = new RegExp(
    String.raw`^("[^"]+"|\S+)\s+(${CARD})\s*(--|\.\.|optionally to|to)\s*(${CARD})\s+("[^"]+"|[^\s:]+)\s*(?::\s*(.*))?$`
);
const isMany = token => /[{}]|more|many|\+/.test(token);

// YAML cardinality (FK on child → parent) → Mermaid "parent <marker> child"
const CARDINALITY_TO_MERMAID = {
    'many-to-one': '||--o{',
    'one-to-one': '||--o|',
    'one-to-many': '}o--||',
    'many-to-many': '}o--o{',
};

export class MermaidConverter {
    /**
     * Convert a schema object to Mermaid erDiagram text.
     * @param {Object} data - Parsed YAML data ({ tables, groups, ... })
     * @returns {{ text: string, warnings: string[] }}
     */
    toMermaid(data) {
        const lost = new Set();
        const altered = [];
        const retargeted = [];
        const composite = [];
        const lines = ['erDiagram'];
        const relationships = [];

        if (data.groups && Object.keys(data.groups).length > 0) lost.add('groups');
        if (data.settings) lost.add('settings');
        if (data.views) lost.add('views');

        for (const [tableName, table] of Object.entries(data.tables || {})) {
            const entity = this.entityName(tableName);
            if (table.description) lost.add('table descriptions');
            if (table.view) lost.add('per-table view overrides');

            lines.push(`    ${entity} {`);
            const compositeFks = tableForeignKeys(table).filter(fk => fk.tableLevel);
            const compositeColumns = new Set(compositeFks.flatMap(fk => fk.columns));
            for (const col of table.columns || []) {
                const type = this.sanitiseToken(String(col.type || 'unknown'));
                const name = this.sanitiseToken(String(col.name));
                if (type !== String(col.type) || name !== String(col.name)) {
                    altered.push(`${tableName}.${col.name}`);
                }

                const keys = [];
                if (col.primary_key) keys.push('PK');
                if (col.foreign_key || compositeColumns.has(col.name)) keys.push('FK');
                if (col.unique) keys.push('UK');

                let line = `        ${type} ${name}`;
                if (keys.length) line += ` ${keys.join(', ')}`;
                if (col.description) {
                    const comment = String(col.description)
                        .replace(/"/g, "'")
                        .replace(/\s*\r?\n\s*/g, ' ');
                    line += ` "${comment}"`;
                }
                lines.push(line);

                if (col.not_null) lost.add('not_null');
                if (col.default !== undefined) lost.add('default values');
                if (col.auto_increment) lost.add('auto_increment');

                const fk = col.foreign_key;
                if (fk && fk.table) {
                    if (fk.on_delete || fk.on_update) lost.add('on_delete/on_update');
                    const marker =
                        CARDINALITY_TO_MERMAID[fk.cardinality] ||
                        CARDINALITY_TO_MERMAID['many-to-one'];
                    relationships.push(
                        `    ${this.entityName(fk.table)} ${marker} ${entity} : "${name}"`
                    );
                    const parentCols = data.tables[fk.table]?.columns || [];
                    if (fk.column && fk.column !== this.defaultTarget(parentCols)?.name) {
                        retargeted.push(`${tableName}.${col.name} → ${fk.table}.${fk.column}`);
                    }
                }
            }
            lines.push('    }');

            // Mermaid has no composite keys: one relationship labelled with all the columns
            for (const fk of compositeFks) {
                if (!fk.refTable) continue;
                if (fk.on_delete || fk.on_update) lost.add('on_delete/on_update');
                const marker =
                    CARDINALITY_TO_MERMAID[fk.cardinality] || CARDINALITY_TO_MERMAID['many-to-one'];
                const label = fk.columns.map(c => this.sanitiseToken(String(c))).join(', ');
                relationships.push(
                    `    ${this.entityName(fk.refTable)} ${marker} ${entity} : "${label}"`
                );
                composite.push(`${tableName} (${fk.columns.join(', ')}) → ${fk.refTable}`);
            }
        }

        const text = [...lines, ...relationships].join('\n') + '\n';
        const warnings = [];
        if (lost.size) warnings.push(`Not supported by Mermaid, omitted: ${[...lost].join(', ')}`);
        if (altered.length) {
            warnings.push(
                `Names/types with characters Mermaid doesn't allow were changed: ${altered.join(', ')}`
            );
        }
        if (retargeted.length) {
            warnings.push(
                `Mermaid can't record which column an FK references; on re-import these will point at the parent's primary key: ${retargeted.join(', ')}`
            );
        }
        if (composite.length) {
            warnings.push(
                `Mermaid has no composite foreign keys; each was written as one relationship and won't re-import as composite: ${composite.join(', ')}`
            );
        }
        return { text, warnings };
    }

    /**
     * Quote an entity name if Mermaid wouldn't accept it bare.
     * @param {string} name
     * @returns {string}
     */
    entityName(name) {
        return SIMPLE_NAME.test(name) ? name : `"${name.replace(/"/g, "'")}"`;
    }

    /**
     * Make an attribute type/name a valid Mermaid token.
     * @param {string} value
     * @returns {string}
     */
    sanitiseToken(value) {
        let out = value.trim().replace(/[^A-Za-z0-9_(),[\]-]/g, '_');
        if (!/^[A-Za-z_*]/.test(out)) out = `_${out}`;
        return out;
    }

    /**
     * Parse Mermaid erDiagram text into a schema object.
     * @param {string} text - Mermaid erDiagram source
     * @returns {{ tables: Object, errors: string[], warnings: string[] }}
     */
    parse(text) {
        const tables = Object.create(null);
        const relationships = [];
        const errors = [];
        const warnings = [];
        const aliases = Object.create(null);
        let currentTable = null;
        let sawHeader = false;

        const ensureTable = raw => {
            const name = aliases[raw] || raw;
            if (!tables[name]) tables[name] = { columns: [] };
            return name;
        };

        const lines = text.replace(/\r\n?/g, '\n').split('\n');
        lines.forEach((rawLine, i) => {
            const line = rawLine.replace(/%%.*$/, '').trim();
            if (!line) return;

            if (!sawHeader) {
                if (line === 'erDiagram') {
                    sawHeader = true;
                } else if (!/^(---|title:|config:)/.test(line) && !/^[\w-]+:/.test(line)) {
                    errors.push(`Line ${i + 1}: expected "erDiagram" header`);
                }
                return;
            }

            if (currentTable) {
                if (line === '}') {
                    currentTable = null;
                    return;
                }
                const col = this.parseAttribute(line);
                if (col) {
                    tables[currentTable].columns.push(col);
                } else {
                    errors.push(`Line ${i + 1}: could not parse attribute "${line}"`);
                }
                return;
            }

            if (/^direction\s+/i.test(line)) return;

            // Entity block: NAME {   or   alias["Display"] {   or   "quoted name" {
            const block = line.match(
                /^("[^"]+"|[^\s{[]+)(?:\s*\[\s*"?([^"\]]+)"?\s*\])?\s*\{\s*(\})?$/
            );
            if (block) {
                const raw = this.unquote(block[1]);
                if (block[2]) aliases[raw] = block[2].trim();
                currentTable = ensureTable(raw);
                if (block[3]) currentTable = null;
                return;
            }

            const rel = line.match(RELATIONSHIP);
            if (rel) {
                relationships.push({
                    left: this.unquote(rel[1]),
                    leftMarker: rel[2],
                    rightMarker: rel[4],
                    right: this.unquote(rel[5]),
                    label: rel[6] ? this.unquote(rel[6].trim()) : '',
                    line: i + 1,
                });
                return;
            }

            // Bare entity declaration, possibly with alias
            const bare = line.match(/^("[^"]+"|[A-Za-z_][\w-]*)(?:\s*\[\s*"?([^"\]]+)"?\s*\])?$/);
            if (bare) {
                const raw = this.unquote(bare[1]);
                if (bare[2]) aliases[raw] = bare[2].trim();
                ensureTable(raw);
                return;
            }

            errors.push(`Line ${i + 1}: unrecognised statement "${line}"`);
        });

        if (!sawHeader) errors.push('Missing "erDiagram" header');

        for (const rel of relationships) {
            ensureTable(rel.left);
            ensureTable(rel.right);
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
                `Entities without attributes got a placeholder "id" column: ${placeholders.join(', ')}`
            );
        }

        // Match FK columns by name for every relationship before any fallback,
        // so a fallback can't take a column a later relationship names.
        const resolved = relationships.map(rel =>
            this.resolveRelationship(tables, rel, ensureTable)
        );
        resolved.forEach(r => this.applyFallback(tables, r, warnings));

        const droppedLabels = relationships.filter(r => r.label && !r.labelUsed).map(r => r.label);
        if (droppedLabels.length)
            warnings.push(`Relationship labels are not kept: ${droppedLabels.join(', ')}`);

        for (const table of Object.values(tables)) {
            for (const col of table.columns) delete col._fk;
        }

        return { tables, errors, warnings };
    }

    /**
     * Parse one attribute line: type name [PK, FK, UK] ["comment"]
     * @param {string} line
     * @returns {Object|null} column definition
     */
    parseAttribute(line) {
        const m = line.match(/^(\S+)\s+(\S+)((?:\s*(?:PK|FK|UK)\s*,?)*)\s*(?:"([^"]*)")?$/);
        if (!m) return null;
        const col = { name: m[2].replace(/^\*/, ''), type: m[1] };
        const keys = (m[3] || '').toUpperCase();
        if (keys.includes('PK') || m[2].startsWith('*')) col.primary_key = true;
        if (keys.includes('UK')) col.unique = true;
        if (keys.includes('FK')) col._fk = true;
        if (m[4]) col.description = m[4];
        return col;
    }

    /**
     * Work out child/parent/target for a relationship and claim an FK column by name.
     */
    resolveRelationship(tables, rel, ensureTable) {
        const leftMany = isMany(rel.leftMarker);
        const rightMany = isMany(rel.rightMarker);

        let child, parent, cardinality;
        if (leftMany && !rightMany) {
            child = ensureTable(rel.left);
            parent = ensureTable(rel.right);
            cardinality = 'many-to-one';
        } else if (!leftMany && rightMany) {
            child = ensureTable(rel.right);
            parent = ensureTable(rel.left);
            cardinality = 'many-to-one';
        } else {
            child = ensureTable(rel.right);
            parent = ensureTable(rel.left);
            cardinality = leftMany ? 'many-to-many' : 'one-to-one';
        }

        const target = this.defaultTarget(tables[parent].columns);
        const lowerParent = parent.toLowerCase();
        const candidates = [
            rel.label,
            `${lowerParent}_id`,
            `${lowerParent}id`,
            `${lowerParent}_${target.name}`,
        ]
            .filter(Boolean)
            .map(n => n.toLowerCase());
        const fk = { table: parent, column: target.name, cardinality };
        const fkCol = tables[child].columns.find(
            c => !c.foreign_key && candidates.includes(c.name.toLowerCase())
        );
        if (fkCol) fkCol.foreign_key = fk;
        return { rel, child, parent, target, fk, fkCol };
    }

    /**
     * Give a relationship with no name-matched column an FK-marked or synthesised one.
     */
    applyFallback(tables, r, warnings) {
        const childCols = tables[r.child].columns;
        let fkCol = r.fkCol || childCols.find(c => c._fk && !c.foreign_key);

        if (!fkCol) {
            const lowerParent = r.parent.toLowerCase();
            let name = `${lowerParent}_id`;
            let n = 2;
            while (childCols.some(c => c.name === name)) name = `${lowerParent}_id_${n++}`;
            fkCol = { name, type: r.target.type };
            childCols.push(fkCol);
            warnings.push(
                `Line ${r.rel.line}: no FK column found in "${r.child}" for "${r.parent}"; added "${name}"`
            );
        }

        r.rel.labelUsed = fkCol.name.toLowerCase() === r.rel.label.toLowerCase();
        fkCol.foreign_key = r.fk;
    }

    /**
     * Column an imported FK points at: first PK, else `id`, else the first column.
     * @param {Object[]} columns
     * @returns {Object|undefined}
     */
    defaultTarget(columns) {
        return columns.find(c => c.primary_key) || columns.find(c => c.name === 'id') || columns[0];
    }

    /**
     * Strip surrounding double quotes.
     * @param {string} value
     * @returns {string}
     */
    unquote(value) {
        return value.replace(/^"(.*)"$/, '$1');
    }
}

export const mermaidConverter = new MermaidConverter();
