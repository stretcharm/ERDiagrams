// PlantUML converter for ER Diagram Viewer
// Converts the app's schema object ({ tables, groups, ... }) to PlantUML
// entity (information engineering) notation. Returns warnings describing
// anything PlantUML can't represent.

import { tableForeignKeys } from './utils.js?v=20261024-175-2';

const SIMPLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// Words that would be read as PlantUML keywords if used as a bare entity name
const RESERVED = new Set([
    'entity',
    'as',
    'package',
    'note',
    'of',
    'left',
    'right',
    'top',
    'bottom',
    'end',
    'title',
    'skinparam',
    'hide',
    'show',
    'together',
    'namespace',
    'class',
    'enum',
    'abstract',
    'interface',
]);

// YAML cardinality → PlantUML relationship, FK (child) table on the left
const CARDINALITY_TO_PLANTUML = {
    'many-to-one': '}o--||',
    'one-to-many': '||--o{',
    'one-to-one': '||--||',
    'many-to-many': '}o--o{',
};

const oneLine = value =>
    String(value)
        .replace(/\s*\r?\n\s*/g, ' ')
        .trim();
const quote = value => `"${oneLine(value).replace(/"/g, "'")}"`;

export class PlantUmlConverter {
    /**
     * Convert a schema object to PlantUML entity-diagram text.
     * @param {Object} data - Parsed YAML data ({ tables, groups, ... })
     * @returns {{ text: string, warnings: string[] }}
     */
    toPlantUml(data) {
        const lost = new Set();
        const tables = data.tables || {};
        const ids = Object.create(null);
        let aliasCount = 0;
        for (const name of Object.keys(tables)) {
            ids[name] =
                SIMPLE_NAME.test(name) && !RESERVED.has(name.toLowerCase())
                    ? name
                    : `e_${++aliasCount}`;
        }

        if (data.settings) lost.add('settings');
        if (data.views) lost.add('views');

        // A table in several groups goes in the first only
        const placed = new Set();
        const packages = [];
        for (const group of Object.values(data.groups || {})) {
            const members = (group.tables || []).filter(t => tables[t] && !placed.has(t));
            members.forEach(t => placed.add(t));
            if (members.length) packages.push({ name: group.name, members });
            if (group.color) lost.add('group colors');
        }

        const lines = ['@startuml', 'hide circle', 'skinparam linetype ortho', ''];
        const entityBlock = (name, indent) =>
            this.entity(name, tables[name], ids[name], lost).map(l => indent + l);

        for (const pkg of packages) {
            lines.push(`package ${quote(pkg.name || 'group')} {`);
            pkg.members.forEach(t => lines.push(...entityBlock(t, '    ')));
            lines.push('}', '');
        }
        for (const name of Object.keys(tables)) {
            if (!placed.has(name)) lines.push(...entityBlock(name, ''));
        }

        const relationships = [];
        const missing = [];
        for (const [name, table] of Object.entries(tables)) {
            // One relationship per FK; a composite FK is labelled with all its columns
            for (const fk of tableForeignKeys(table)) {
                if (!fk.refTable) continue;
                const label = fk.columns.join(', ');
                if (fk.on_delete || fk.on_update) lost.add('on_delete/on_update');
                if (!tables[fk.refTable]) {
                    const source = fk.columns.length > 1 ? `(${label})` : label;
                    missing.push(`${name}.${source} → ${fk.refTable}`);
                    continue;
                }
                const marker =
                    CARDINALITY_TO_PLANTUML[fk.cardinality] ||
                    CARDINALITY_TO_PLANTUML['many-to-one'];
                relationships.push(
                    `${ids[name]} ${marker} ${ids[fk.refTable]} : ${oneLine(label)}`
                );
            }
        }
        if (relationships.length) lines.push('', ...relationships);
        lines.push('', '@enduml');

        const warnings = [];
        if (lost.size) {
            warnings.push(`Not supported by PlantUML, omitted: ${[...lost].join(', ')}`);
        }
        if (missing.length) {
            warnings.push(`Relationships to unknown tables were skipped: ${missing.join(', ')}`);
        }
        return { text: lines.join('\n') + '\n', warnings };
    }

    /**
     * Build the lines of one entity block (plus its description note).
     * @param {string} name - Table name
     * @param {Object} table
     * @param {string} id - Bare identifier or alias used in the output
     * @param {Set<string>} lost - Collects unsupported features
     * @returns {string[]}
     */
    entity(name, table, id, lost) {
        const head = id === name ? `entity ${id} {` : `entity ${quote(name)} as ${id} {`;
        const pks = [];
        const rest = [];
        const fkColumns = new Set(tableForeignKeys(table).flatMap(fk => fk.columns));
        for (const col of table.columns || []) {
            let line = col.primary_key || col.not_null ? '* ' : '';
            line += oneLine(col.name);
            if (col.type) line += ` : ${oneLine(col.type)}`;
            if (col.primary_key) line += ' <<PK>>';
            if (col.foreign_key || fkColumns.has(col.name)) line += ' <<FK>>';
            if (col.unique) line += ' <<UK>>';
            (col.primary_key ? pks : rest).push(`    ${line}`);

            if (col.description) lost.add('column descriptions');
            if (col.default !== undefined) lost.add('default values');
            if (col.auto_increment) lost.add('auto_increment');
        }
        if (table.view) lost.add('per-table view overrides');

        const lines = [head, ...pks];
        if (pks.length && rest.length) lines.push('    --');
        lines.push(...rest, '}');
        if (table.description) lines.push(`note right of ${id} : ${oneLine(table.description)}`);
        return lines;
    }
}

export const plantUmlConverter = new PlantUmlConverter();
