// Data dictionary exporter for ER Diagram Viewer
// Renders the schema object ({ tables, groups, ... }) as Markdown or a standalone HTML
// document: one section per table, grouped by `groups`, with a table of contents.

import { tableForeignKeys, tableIndexes } from './utils.js?v=20261024-175-2';

const OTHER_TABLES = 'Other tables';
const COLUMN_HEADERS = [
    'Column',
    'Type',
    'Key',
    'Nullable',
    'Default',
    'References',
    'Description',
];

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => HTML_ESCAPES[ch]);

// Escape Markdown-significant characters in inline text; newlines become <br> so they
// can't break out of a table row.
const escapeMarkdown = value =>
    String(value ?? '')
        .replace(/[\\`*_[\]<>|]/g, ch => `\\${ch}`)
        .replace(/\r\n?|\n/g, '<br>');

const HTML_STYLE = `:root { color-scheme: light dark; --fg: #1f2328; --bg: #ffffff; --muted: #59636e; --border: #d1d9e0; --head: #f6f8fa; --link: #0969da; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --bg: #0d1117; --muted: #9198a1; --border: #3d444d; --head: #151b23; --link: #4493f8; } }
body { font: 15px/1.5 system-ui, sans-serif; color: var(--fg); background: var(--bg); max-width: 960px; margin: 0 auto; padding: 24px; }
a { color: var(--link); }
h1, h2, h3 { line-height: 1.25; }
h2 { border-bottom: 1px solid var(--border); padding-bottom: 4px; margin-top: 2em; }
table { border-collapse: collapse; width: 100%; margin: 8px 0 16px; }
th, td { border: 1px solid var(--border); padding: 4px 8px; text-align: left; vertical-align: top; }
th { background: var(--head); }
.muted { color: var(--muted); }
.desc { white-space: pre-line; }`;

export class DataDictionaryGenerator {
    /**
     * Generate the data dictionary as Markdown.
     * @param {Object} data - Parsed YAML data ({ tables, groups, ... })
     * @returns {{ text: string, warnings: string[] }}
     */
    toMarkdown(data) {
        const { sections, anchors, warnings } = this.buildModel(data);
        const lines = ['# Data Dictionary', ''];

        if (!sections.length) {
            lines.push('_No tables._', '');
            return { text: lines.join('\n'), warnings };
        }

        lines.push('## Contents', '');
        for (const section of sections) {
            lines.push(`- **${escapeMarkdown(section.name)}**`);
            for (const name of section.tables) {
                lines.push(`    - [${escapeMarkdown(name)}](#${anchors.get(name)})`);
            }
        }
        lines.push('');

        for (const section of sections) {
            lines.push(`## ${escapeMarkdown(section.name)}`, '');
            for (const name of section.tables) {
                const table = data.tables[name];
                lines.push(`<a id="${anchors.get(name)}"></a>`, '');
                lines.push(`### ${escapeMarkdown(name)}`, '');
                if (table.description) lines.push(escapeMarkdown(table.description), '');
                const columns = table.columns || [];
                if (!columns.length) {
                    lines.push('_No columns._', '');
                    continue;
                }
                lines.push(
                    `| ${COLUMN_HEADERS.join(' | ')} |`,
                    `| ${COLUMN_HEADERS.map(() => '---').join(' | ')} |`
                );
                for (const col of columns) {
                    const cells = this.columnCells(col, anchors, table);
                    lines.push(`| ${cells.map(c => escapeMarkdown(c.text)).join(' | ')} |`);
                }
                lines.push('');
                const indexes = tableIndexes(table).map(ix => this.indexText(ix));
                if (indexes.length) {
                    lines.push(
                        '**Indexes**',
                        '',
                        ...indexes.map(t => `- ${escapeMarkdown(t)}`),
                        ''
                    );
                }
            }
        }
        return { text: lines.join('\n'), warnings };
    }

    /**
     * Generate the data dictionary as a complete, self-contained HTML document.
     * @param {Object} data - Parsed YAML data ({ tables, groups, ... })
     * @returns {{ text: string, warnings: string[] }}
     */
    toHtml(data) {
        const { sections, anchors, warnings } = this.buildModel(data);
        const out = [
            '<!DOCTYPE html>',
            '<html lang="en">',
            '<head>',
            '<meta charset="utf-8">',
            '<meta name="viewport" content="width=device-width, initial-scale=1">',
            '<title>Data Dictionary</title>',
            `<style>\n${HTML_STYLE}\n</style>`,
            '</head>',
            '<body>',
            '<h1>Data Dictionary</h1>',
        ];

        if (!sections.length) {
            out.push('<p class="muted">No tables.</p>');
        } else {
            out.push('<nav>', '<h2>Contents</h2>', '<ul>');
            for (const section of sections) {
                out.push(`<li><strong>${escapeHtml(section.name)}</strong>`, '<ul>');
                for (const name of section.tables) {
                    out.push(`<li><a href="#${anchors.get(name)}">${escapeHtml(name)}</a></li>`);
                }
                out.push('</ul>', '</li>');
            }
            out.push('</ul>', '</nav>');
        }

        for (const section of sections) {
            out.push(`<h2>${escapeHtml(section.name)}</h2>`);
            for (const name of section.tables) {
                const table = data.tables[name];
                out.push(`<section id="${anchors.get(name)}">`, `<h3>${escapeHtml(name)}</h3>`);
                if (table.description) {
                    out.push(`<p class="desc">${escapeHtml(table.description)}</p>`);
                }
                const columns = table.columns || [];
                if (!columns.length) {
                    out.push('<p class="muted">No columns.</p>', '</section>');
                    continue;
                }
                out.push(
                    '<table>',
                    `<thead><tr>${COLUMN_HEADERS.map(h => `<th>${h}</th>`).join('')}</tr></thead>`,
                    '<tbody>'
                );
                for (const col of columns) {
                    const cells = this.columnCells(col, anchors, table).map(c =>
                        c.ref
                            ? `<td><a href="#${c.ref}">${escapeHtml(c.text)}</a></td>`
                            : `<td>${escapeHtml(c.text)}</td>`
                    );
                    out.push(`<tr>${cells.join('')}</tr>`);
                }
                out.push('</tbody>', '</table>');
                const indexes = tableIndexes(table).map(ix => this.indexText(ix));
                if (indexes.length) {
                    out.push(
                        '<p><strong>Indexes</strong></p>',
                        `<ul>${indexes.map(t => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`
                    );
                }
                out.push('</section>');
            }
        }

        out.push('</body>', '</html>', '');
        return { text: out.join('\n'), warnings };
    }

    /**
     * Group tables into sections and assign unique anchors.
     * A table in several groups is listed under the first; the rest go under "Other tables".
     * @param {Object} data
     * @returns {{ sections: {name: string, tables: string[]}[], anchors: Map<string, string>, warnings: string[] }}
     */
    buildModel(data) {
        const tables = (data && data.tables) || {};
        const names = Object.keys(tables);
        const warnings = [];

        const anchors = new Map();
        const used = new Set();
        for (const name of names) {
            const slug = String(name)
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '');
            const base = `table-${slug || 'unnamed'}`;
            let anchor = base;
            for (let n = 2; used.has(anchor); n++) anchor = `${base}-${n}`;
            used.add(anchor);
            anchors.set(name, anchor);
        }

        const placed = new Set();
        const sections = [];
        for (const [key, group] of Object.entries((data && data.groups) || {})) {
            const members = [];
            for (const name of (group && group.tables) || []) {
                if (!Object.prototype.hasOwnProperty.call(tables, name)) continue;
                if (placed.has(name)) continue;
                placed.add(name);
                members.push(name);
            }
            if (members.length) {
                sections.push({ name: (group && group.name) || key, tables: members });
            }
        }
        const others = names.filter(name => !placed.has(name));
        if (others.length) {
            sections.push({ name: sections.length ? OTHER_TABLES : 'Tables', tables: others });
        }
        return { sections, anchors, warnings };
    }

    /**
     * One line describing an index, e.g. "ix_person_name: (last_name, first_name), unique".
     * @param {{columns: string[], unique?: boolean, name?: string}} ix
     * @returns {string}
     */
    indexText(ix) {
        const text = `(${ix.columns.join(', ')})${ix.unique ? ', unique' : ''}`;
        return ix.name ? `${ix.name}: ${text}` : text;
    }

    /**
     * Cell values for one column row; `ref` is the anchor of a referenced table, if any.
     * @param {Object} col
     * @param {Map<string, string>} anchors
     * @param {Object} [table] - The column's table, for its table-level (composite) FKs
     * @returns {{ text: string, ref?: string }[]}
     */
    columnCells(col, anchors, table) {
        const composite = col.foreign_key
            ? null
            : tableForeignKeys(table).find(f => f.tableLevel && f.columns.includes(col.name));
        const keys = [];
        if (col.primary_key) keys.push('PK');
        if (col.foreign_key || composite) keys.push('FK');
        const nullable = col.primary_key || col.not_null ? 'No' : 'Yes';

        const fk = col.foreign_key;
        let reference = { text: '' };
        if (fk && fk.table) {
            const target = fk.column ? `${fk.table}.${fk.column}` : String(fk.table);
            reference = {
                text: `${target} (${fk.cardinality || 'many-to-one'})`,
                ref: anchors.get(fk.table),
            };
        } else if (composite && composite.refTable) {
            // Each column of a composite FK shows the column it maps to
            const refColumn = composite.refColumns[composite.columns.indexOf(col.name)];
            reference = {
                text: `${composite.refTable}.${refColumn} (${composite.cardinality || 'many-to-one'}, composite)`,
                ref: anchors.get(composite.refTable),
            };
        }
        return [
            { text: col.name },
            { text: col.type || '' },
            { text: keys.join(', ') },
            { text: nullable },
            { text: col.default === undefined || col.default === null ? '' : String(col.default) },
            reference,
            { text: col.description || '' },
        ];
    }
}

export const dataDictionaryGenerator = new DataDictionaryGenerator();
