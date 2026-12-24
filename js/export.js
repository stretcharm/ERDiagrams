// Export functionality for ER Diagram Viewer

import {
    showToast,
    downloadFile,
    tableForeignKeys,
    tableIndexes,
    enumValues,
} from './utils.js?v=20261224-211';
import { diagramRenderer } from './diagram-renderer.js?v=20261224-211';

// Whether the columns lead one of the indexes, so that index also serves them
const leadsIndex = (columns, indexes) =>
    indexes.some(ix => columns.every((c, i) => ix.columns[i] === c));

// Run bytes through a Compression/DecompressionStream and collect the output
async function pipeThrough(bytes, stream) {
    const writer = stream.writable.getWriter();
    // Not awaited (the reads below drain the stream); a stream error also rejects
    // those reads, which report it, so these promises' copies are swallowed
    writer.write(bytes).catch(() => {});
    writer.close().catch(() => {});
    const chunks = [];
    const reader = stream.readable.getReader();
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
        chunks.push(r.value);
    }
    const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    chunks.forEach(c => {
        out.set(c, offset);
        offset += c.length;
    });
    return out;
}

// Canvas limits that current browsers handle: longest side, and total pixels (4 bytes each)
const MAX_IMAGE_SIDE = 16384;
const MAX_IMAGE_PIXELS = 1e8;

/**
 * Largest scale, up to the requested one, at which an image stays within the canvas limits.
 * @param {number} width - Unscaled width
 * @param {number} height - Unscaled height
 * @param {number} requested - Wanted scale
 * @returns {number}
 */
export function fitImageScale(width, height, requested) {
    return Math.min(
        requested,
        MAX_IMAGE_SIDE / Math.max(width, height),
        Math.sqrt(MAX_IMAGE_PIXELS / (width * height))
    );
}

/**
 * Export Manager class for handling various export formats
 */
export class ExportManager {
    constructor() {
        this.canvasElement = null;
        this.svgElement = null;
    }

    /**
     * Initialize with canvas and SVG elements
     * @param {HTMLElement} canvas - Canvas element
     * @param {SVGElement} svg - SVG element
     */
    init(canvas, svg) {
        this.canvasElement = canvas;
        this.svgElement = svg;
    }

    /**
     * Temporarily mount every table (defeating virtualization) so export
     * captures the full diagram, not just the tables in the last-viewed
     * viewport. Returns a restore function that puts the real viewport back.
     * @returns {Function} restore callback
     */
    _mountAllForExport() {
        if (!diagramRenderer.virtualizationActive) return () => {};

        const restoreRect = diagramRenderer._lastViewportRect;
        const fullRect = diagramRenderer.getFullContentRect();
        if (fullRect) diagramRenderer.updateVirtualViewport(fullRect);

        return () => {
            if (restoreRect) diagramRenderer.updateVirtualViewport(restoreRect);
        };
    }

    /**
     * Export the whole diagram as a PNG image, whatever the current zoom and pan
     * @param {string} filename - Output filename
     * @param {{scale?: number, transparent?: boolean}} [options] - Pixels per diagram unit
     *     (lowered for diagrams too big for the browser), and whether to leave out the background
     * @returns {Promise<boolean>} Success status
     */
    async exportAsPNG(filename = 'er-diagram.png', { scale = 2, transparent = false } = {}) {
        const restoreViewport = this._mountAllForExport();
        try {
            // Check if html2canvas is available
            if (typeof html2canvas === 'undefined') {
                showToast('PNG export requires html2canvas library', 'error');
                return false;
            }

            showToast('Generating PNG...', 'info', 2000);

            const bbox = this._calculateBoundingBox();
            const { x, y, width, height } = bbox;
            const colors = this._resolveThemeColors();
            const usedScale = fitImageScale(width, height, scale);
            const canvas = await html2canvas(this.canvasElement, {
                backgroundColor: transparent ? null : colors.bgPrimary,
                scale: usedScale,
                logging: false,
                x,
                y,
                width,
                height,
                onclone: (_doc, element) => this._prepareCloneForPNG(element, bbox, colors),
            });

            const blob = await new Promise(resolve => canvas.toBlob(resolve));
            if (!blob) throw new Error('the image is too large for this browser');
            downloadFile(blob, filename, 'image/png');
            if (usedScale < scale) {
                showToast(
                    `PNG exported at ${usedScale.toFixed(1)}x: the diagram is too large for ${scale}x`,
                    'warning',
                    6000
                );
            } else {
                showToast('PNG exported successfully!', 'success');
            }
            return true;
        } catch (error) {
            console.error('Error exporting PNG:', error);
            showToast('Failed to export PNG: ' + error.message, 'error');
            return false;
        } finally {
            restoreViewport();
        }
    }

    /**
     * Undo zoom and pan on html2canvas's copy of the canvas, and size its connector layer to the
     * exported area: that layer is drawn as a separate image, which clips it to its own box and
     * can't see the page's CSS variables.
     * @param {HTMLElement} element - Cloned canvas element
     * @param {{x: number, y: number, width: number, height: number}} bbox - Exported area
     * @param {Object} colors - Resolved theme colours
     */
    _prepareCloneForPNG(element, bbox, colors) {
        element.style.transition = 'none';
        element.style.transform = 'none';
        // html2canvas draws shadows from 10000px away, which on a bigger image is inside it
        const style = element.ownerDocument.createElement('style');
        style.textContent = '* { box-shadow: none !important; }';
        element.append(style);
        // Their color-mix() background is a colour html2canvas can't parse: it would give up
        element.querySelectorAll('.table-scroll-hint').forEach(hint => {
            hint.style.background = colors.bgTable;
        });
        const svg = element.querySelector(':scope > svg');
        if (!svg) return;
        svg.style.left = `${bbox.x}px`;
        svg.style.top = `${bbox.y}px`;
        svg.style.width = `${bbox.width}px`;
        svg.style.height = `${bbox.height}px`;
        svg.setAttribute('viewBox', `${bbox.x} ${bbox.y} ${bbox.width} ${bbox.height}`);
        this._inlineColorsOnSVGClone(svg, colors);
    }

    /**
     * Export diagram as SVG
     * @param {string} filename - Output filename
     * @returns {boolean} Success status
     */
    exportAsSVG(filename = 'er-diagram.svg') {
        const restoreViewport = this._mountAllForExport();
        try {
            const colors = this._resolveThemeColors();
            // render() replaces the canvas SVG, so use the renderer's live layer
            const svgClone = (diagramRenderer.svgLayer || this.svgElement).cloneNode(true);

            // Resolve var(--*) on cloned connector paths/markers
            this._inlineColorsOnSVGClone(svgClone, colors);

            const tables = this.canvasElement.querySelectorAll('.table:not(.stub-node)');
            const stubs = this.canvasElement.querySelectorAll('.table.stub-node');
            const tableGroups = this.canvasElement.querySelectorAll('.table-group');

            const containerSVG = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            containerSVG.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

            const bbox = this._calculateBoundingBox();
            containerSVG.setAttribute(
                'viewBox',
                `${bbox.x} ${bbox.y} ${bbox.width} ${bbox.height}`
            );
            containerSVG.setAttribute('width', bbox.width);
            containerSVG.setAttribute('height', bbox.height);

            const styleElement = document.createElementNS('http://www.w3.org/2000/svg', 'style');
            styleElement.textContent = `text { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; }`;
            containerSVG.appendChild(styleElement);

            // Reuse existing connector paths verbatim (already canvas-local)
            containerSVG.appendChild(svgClone.querySelector('defs').cloneNode(true));
            svgClone
                .querySelectorAll(':scope > path, :scope > line, :scope > text')
                .forEach(el => containerSVG.appendChild(el.cloneNode(true)));

            tableGroups.forEach(group =>
                containerSVG.appendChild(this._convertGroupToSVG(group, colors))
            );
            stubs.forEach(stub => containerSVG.appendChild(this._convertStubToSVG(stub, colors)));
            tables.forEach(table =>
                containerSVG.appendChild(this._convertTableToSVG(table, colors))
            );

            const svgString = new XMLSerializer().serializeToString(containerSVG);
            downloadFile(
                '<?xml version="1.0" encoding="UTF-8"?>\n' + svgString,
                filename,
                'image/svg+xml'
            );
            showToast('SVG exported successfully!', 'success');
            return true;
        } catch (error) {
            console.error('Error exporting SVG:', error);
            showToast('Failed to export SVG: ' + error.message, 'error');
            return false;
        } finally {
            restoreViewport();
        }
    }

    /** Resolve all theme CSS custom properties to concrete colour strings. */
    _resolveThemeColors() {
        const style = getComputedStyle(document.body); // themes are set on <body>
        const get = v => style.getPropertyValue(v).trim();
        return {
            bgTable: get('--bg-table'),
            bgHeader: get('--bg-header') || get('--bg-table'),
            bgPrimary: get('--bg-primary'),
            borderColor: get('--border-color'),
            groupBorder: get('--group-border') || get('--border-color'),
            textPrimary: get('--text-primary'),
            textSecondary: get('--text-secondary'),
            connectionColor: get('--connection-color'),
            pkColor: get('--pk-color') || get('--accent-color') || '#4a9eff',
            fkColor: get('--fk-color') || get('--text-secondary'),
        };
    }

    /** Replace var(--*) attribute values on a cloned SVG in-place. */
    _inlineColorsOnSVGClone(svgEl, colors) {
        const varMap = {
            'var(--connection-color)': colors.connectionColor,
            'var(--text-primary)': colors.textPrimary,
            'var(--border-color)': colors.borderColor,
            'var(--bg-primary)': colors.bgPrimary,
            'var(--group-border)': colors.groupBorder,
        };
        svgEl.querySelectorAll('*').forEach(el => {
            ['fill', 'stroke'].forEach(attr => {
                const val = el.getAttribute(attr);
                if (val && varMap[val]) el.setAttribute(attr, varMap[val]);
            });
        });
    }

    /** Canvas-local position of an element (unaffected by zoom/pan transform). */
    _canvasLocal(el) {
        const rect = diagramRenderer.getElementCanvasRect(el);
        return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
    }

    _convertTableToSVG(table, colors) {
        const { x, y, w, h } = this._canvasLocal(table);
        const ns = 'http://www.w3.org/2000/svg';
        const g = document.createElementNS(ns, 'g');
        g.setAttribute('transform', `translate(${x},${y})`);

        // Background
        const bg = document.createElementNS(ns, 'rect');
        bg.setAttribute('width', w);
        bg.setAttribute('height', h);
        bg.setAttribute('fill', colors.bgTable);
        bg.setAttribute('stroke', colors.borderColor);
        bg.setAttribute('stroke-width', '2');
        bg.setAttribute('rx', '8');
        g.appendChild(bg);

        // Header bar
        const headerEl = table.querySelector('.table-header');
        const headerH = headerEl ? headerEl.offsetHeight : 36;
        const header = document.createElementNS(ns, 'rect');
        header.setAttribute('width', w);
        header.setAttribute('height', headerH);
        header.setAttribute('fill', colors.bgHeader);
        header.setAttribute('rx', '8');
        header.setAttribute('ry', '8');
        g.appendChild(header);
        // square off bottom corners of header
        const headerFill = document.createElementNS(ns, 'rect');
        headerFill.setAttribute('y', headerH / 2);
        headerFill.setAttribute('width', w);
        headerFill.setAttribute('height', headerH / 2);
        headerFill.setAttribute('fill', colors.bgHeader);
        g.appendChild(headerFill);

        // Table name
        const tableName = table.getAttribute('data-table-name');
        const nameText = document.createElementNS(ns, 'text');
        nameText.setAttribute('x', '12');
        nameText.setAttribute('y', Math.round(headerH * 0.65));
        nameText.setAttribute('fill', colors.textPrimary);
        nameText.setAttribute('font-weight', 'bold');
        nameText.setAttribute('font-size', '14');
        nameText.textContent = tableName || '';
        g.appendChild(nameText);

        // Fields
        const fields = table.querySelectorAll('.field');
        let yOff = headerH;
        fields.forEach(field => {
            const isPK = !!field.querySelector('.pk-icon');
            const isFK = !!field.querySelector('.fk-icon');
            const rowH = field.offsetHeight || 24;

            const rowBg = document.createElementNS(ns, 'rect');
            rowBg.setAttribute('y', yOff);
            rowBg.setAttribute('width', w);
            rowBg.setAttribute('height', rowH);
            rowBg.setAttribute('fill', isPK ? colors.pkColor + '22' : 'transparent');
            g.appendChild(rowBg);

            // PK/FK badge
            if (isPK || isFK) {
                const badge = document.createElementNS(ns, 'text');
                badge.setAttribute('x', '8');
                badge.setAttribute('y', yOff + Math.round(rowH * 0.65));
                badge.setAttribute('fill', isPK ? colors.pkColor : colors.fkColor);
                badge.setAttribute('font-size', '10');
                badge.setAttribute('font-weight', 'bold');
                badge.textContent = isPK ? 'PK' : 'FK';
                g.appendChild(badge);
            }

            const nameEl = field.querySelector('.field-name');
            const typeEl = field.querySelector('.field-type');
            const fieldLabel = document.createElementNS(ns, 'text');
            fieldLabel.setAttribute('x', isPK || isFK ? '32' : '12');
            fieldLabel.setAttribute('y', yOff + Math.round(rowH * 0.65));
            fieldLabel.setAttribute('fill', colors.textPrimary);
            fieldLabel.setAttribute('font-size', '12');
            fieldLabel.textContent = nameEl ? nameEl.textContent.trim() : '';
            g.appendChild(fieldLabel);

            if (typeEl) {
                const typeLabel = document.createElementNS(ns, 'text');
                typeLabel.setAttribute('x', w - 8);
                typeLabel.setAttribute('y', yOff + Math.round(rowH * 0.65));
                typeLabel.setAttribute('fill', colors.textSecondary);
                typeLabel.setAttribute('font-size', '11');
                typeLabel.setAttribute('text-anchor', 'end');
                typeLabel.textContent = typeEl.textContent.trim();
                g.appendChild(typeLabel);
            }

            // Row separator
            const sep = document.createElementNS(ns, 'line');
            sep.setAttribute('x1', '0');
            sep.setAttribute('y1', yOff + rowH);
            sep.setAttribute('x2', w);
            sep.setAttribute('y2', yOff + rowH);
            sep.setAttribute('stroke', colors.borderColor);
            sep.setAttribute('stroke-width', '0.5');
            g.appendChild(sep);

            yOff += rowH;
        });

        return g;
    }

    _convertGroupToSVG(group, colors) {
        const { x, y, w, h } = this._canvasLocal(group);
        const ns = 'http://www.w3.org/2000/svg';
        const g = document.createElementNS(ns, 'g');
        g.setAttribute('transform', `translate(${x},${y})`);

        const bg = document.createElementNS(ns, 'rect');
        bg.setAttribute('width', w);
        bg.setAttribute('height', h);
        bg.setAttribute('fill', colors.bgTable + '18');
        // Computed style resolves var(--group-border) for groups without an explicit colour
        const computedBorder = getComputedStyle(group).borderColor;
        const border = computedBorder && !computedBorder.includes('var(') ? computedBorder : '';
        bg.setAttribute('stroke', border || colors.groupBorder);
        bg.setAttribute('stroke-width', '2');
        bg.setAttribute('stroke-dasharray', '6,4');
        bg.setAttribute('rx', '12');
        g.appendChild(bg);

        const groupName = group.getAttribute('data-group-name');
        if (groupName) {
            const title = document.createElementNS(ns, 'text');
            title.setAttribute('x', '14');
            title.setAttribute('y', '24');
            title.setAttribute('fill', colors.textPrimary);
            title.setAttribute('font-weight', 'bold');
            title.setAttribute('font-size', '13');
            title.textContent = groupName;
            g.appendChild(title);
        }

        return g;
    }

    _convertStubToSVG(stub, colors) {
        const { x, y, w, h } = this._canvasLocal(stub);
        const ns = 'http://www.w3.org/2000/svg';
        const g = document.createElementNS(ns, 'g');
        g.setAttribute('transform', `translate(${x},${y})`);

        const bg = document.createElementNS(ns, 'rect');
        bg.setAttribute('width', w);
        bg.setAttribute('height', h);
        bg.setAttribute('fill', colors.bgTable);
        bg.setAttribute('stroke', colors.borderColor);
        bg.setAttribute('stroke-width', '1');
        bg.setAttribute('stroke-dasharray', '4,3');
        bg.setAttribute('rx', '6');
        g.appendChild(bg);

        const label = stub.querySelector('.stub-header strong');
        const t = document.createElementNS(ns, 'text');
        t.setAttribute('x', w / 2);
        t.setAttribute('y', h / 2 + 4);
        t.setAttribute('fill', colors.textSecondary);
        t.setAttribute('font-size', '11');
        t.setAttribute('text-anchor', 'middle');
        t.textContent = label
            ? label.textContent.trim()
            : stub.getAttribute('data-table-name') || '';
        g.appendChild(t);

        return g;
    }

    _calculateBoundingBox() {
        const elements = this.canvasElement.querySelectorAll('.table, .table-group');
        if (elements.length === 0) return { x: 0, y: 0, width: 800, height: 600 };

        let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;
        elements.forEach(el => {
            const { x, y, w, h } = this._canvasLocal(el);
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x + w);
            maxY = Math.max(maxY, y + h);
        });

        const pad = 50;
        return {
            x: minX - pad,
            y: minY - pad,
            width: maxX - minX + pad * 2,
            height: maxY - minY + pad * 2,
        };
    }

    /**
     * Format SVG string
     * @param {string} svg - SVG string
     * @returns {string} Formatted SVG
     */
    formatSVG(svg) {
        return '<?xml version="1.0" encoding="UTF-8"?>\n' + svg;
    }

    /**
     * Export as SQL DDL
     * @param {Object} data - Diagram data
     * @param {string} dialect - SQL dialect (postgresql, mysql, sqlite, sqlserver)
     * @param {string} filename - Output filename
     * @returns {boolean} Success status
     */
    exportAsSQL(data, dialect = 'postgresql', filename = 'schema.sql') {
        try {
            if (!data || !data.tables) {
                showToast('No data to export', 'error');
                return false;
            }

            const sql = this.generateSQL(data.tables, dialect, data.enums);
            downloadFile(sql, filename, 'text/plain');
            showToast('SQL exported successfully!', 'success');

            return true;
        } catch (error) {
            console.error('Error exporting SQL:', error);
            showToast('Failed to export SQL: ' + error.message, 'error');
            return false;
        }
    }

    /**
     * Generate SQL DDL from table data
     * @param {Object} tables - Tables data
     * @param {string} dialect - SQL dialect
     * @param {Object} [enums] - The model's `enums`: PostgreSQL gets a CREATE TYPE for each,
     *     MySQL an inline ENUM(...) column type, others a string type and a CHECK constraint
     * @param {{types?: boolean}} [options] - types: false leaves out the CREATE TYPEs (the
     *     migration creates new enums itself)
     * @returns {string} SQL DDL
     */
    generateSQL(tables, dialect, enums = {}, { types = true } = {}) {
        const statements = [];
        const foreignKeys = [];
        const indexes = [];
        const commentStatements = [];
        const mssql = dialect === 'sqlserver';

        statements.push(`-- Generated SQL Schema (${dialect})`);
        statements.push(`-- Generated on: ${new Date().toLocaleString()}\n`);

        if (dialect === 'postgresql' && types) {
            const enumNames = Object.keys(enums || {}).filter(name => enumValues(enums, name));
            enumNames.forEach(name => {
                statements.push(this.createEnumStatement(name, enums[name]));
            });
            if (enumNames.length) statements.push('');
        }

        // Create tables
        Object.keys(tables).forEach(tableName => {
            const table = tables[tableName];
            let createTable = `CREATE TABLE ${this.quoteIdentifier(tableName, dialect)} (\n`;

            const columns = [];
            const primaryKeys = [];
            const inlineForeignKeys = [];
            const soleKey = (table.columns || []).filter(c => c.primary_key).length === 1;
            let inlinePk = false;

            if (table.columns) {
                table.columns.forEach(column => {
                    const quotedName = this.quoteIdentifier(column.name, dialect);
                    let columnDef = `  ${quotedName} ${this.mapType(column.type, dialect, enums)}`;

                    // SQLite only accepts AUTOINCREMENT as INTEGER PRIMARY KEY AUTOINCREMENT
                    if (
                        dialect === 'sqlite' &&
                        column.auto_increment &&
                        column.primary_key &&
                        soleKey
                    ) {
                        columnDef = `  ${quotedName} INTEGER PRIMARY KEY AUTOINCREMENT`;
                        inlinePk = true;
                    } else if (column.auto_increment && dialect !== 'sqlite') {
                        columnDef += this.getAutoIncrementSyntax(dialect);
                    }

                    const fk = column.foreign_key;
                    // one-to-one: at most one child row per parent, unless the column is the sole PK
                    const needsUnique =
                        column.unique ||
                        (fk && fk.cardinality === 'one-to-one' && !(column.primary_key && soleKey));

                    // Handle unique
                    if (needsUnique) {
                        columnDef += ' UNIQUE';
                    }

                    // Handle not null (primary keys are always NOT NULL)
                    if ((column.primary_key || column.not_null) && !inlinePk) {
                        columnDef += ' NOT NULL';
                    }

                    if (column.default !== undefined && column.default !== null && !inlinePk) {
                        columnDef += ` DEFAULT ${this.sqlDefault(column.default, column.type, dialect)}`;
                    }
                    columnDef += this.enumCheck(column, enums, dialect);
                    if (column.primary_key) {
                        primaryKeys.push(column.name);
                    }

                    if (column.description) {
                        if (dialect === 'mysql') {
                            columnDef += ` COMMENT ${this.sqlString(column.description, dialect)}`;
                        } else if (dialect === 'sqlite') {
                            // Prefix every line so a multi-line description cannot escape the comment
                            columnDef =
                                this.lineComments(column.description, '  ') + '\n' + columnDef;
                        } else {
                            commentStatements.push(
                                this.commentStatement(
                                    dialect,
                                    tableName,
                                    column.name,
                                    column.description
                                )
                            );
                        }
                    }

                    columns.push(columnDef);

                    // Store foreign keys for later
                    if (fk) {
                        const entry = {
                            table: tableName,
                            column: column.name,
                            refTable: fk.table,
                            refColumn: fk.column,
                            onDelete: fk.on_delete,
                            onUpdate: fk.on_update,
                        };
                        foreignKeys.push(entry);
                        if (dialect === 'sqlite') inlineForeignKeys.push(entry);
                        if (fk.cardinality === 'many-to-many') {
                            const note = `${tableName}.${column.name} is many-to-many; a single FK column cannot model it (use a junction table)`;
                            statements.push(`-- WARNING: ${note.replace(/[\r\n]+/g, ' ')}`);
                        }
                    }
                });
            }

            // Table-level (composite) foreign keys: one constraint over all their columns
            const tableConstraints = [];
            tableForeignKeys(table)
                .filter(fk => fk.tableLevel)
                .forEach(fk => {
                    const entry = {
                        table: tableName,
                        columns: fk.columns,
                        refTable: fk.refTable,
                        refColumns: fk.refColumns,
                        onDelete: fk.on_delete,
                        onUpdate: fk.on_update,
                    };
                    foreignKeys.push(entry);
                    if (dialect === 'sqlite') inlineForeignKeys.push(entry);
                    // one-to-one: the column combination is unique, unless it is the whole PK
                    const isPk =
                        fk.columns.length === primaryKeys.length &&
                        fk.columns.every(c => primaryKeys.includes(c));
                    if (fk.cardinality === 'one-to-one' && !isPk) {
                        const cols = fk.columns.map(c => this.quoteIdentifier(c, dialect));
                        tableConstraints.push(`UNIQUE (${cols.join(', ')})`);
                    }
                    if (fk.cardinality === 'many-to-many') {
                        const note = `${tableName} (${fk.columns.join(', ')}) is many-to-many; a foreign key cannot model it (use a junction table)`;
                        statements.push(`-- WARNING: ${note.replace(/[\r\n]+/g, ' ')}`);
                    }
                });

            tableIndexes(table).forEach(index => indexes.push({ table: tableName, index }));

            createTable += columns.join(',\n');

            // Add primary key constraint
            if (primaryKeys.length > 0 && !inlinePk) {
                createTable += `,\n  PRIMARY KEY (${primaryKeys.map(pk => this.quoteIdentifier(pk, dialect)).join(', ')})`;
            }

            tableConstraints.forEach(constraint => {
                createTable += `,\n  ${constraint}`;
            });

            // SQLite cannot ALTER TABLE ADD CONSTRAINT, so its FKs go inline
            inlineForeignKeys.forEach(fk => {
                createTable += `,\n  ${this.foreignKeyClause(fk, dialect)}`;
            });

            createTable += '\n)';

            // Add table options for MySQL
            if (dialect === 'mysql') {
                createTable += ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
                if (table.description) {
                    createTable += ` COMMENT=${this.sqlString(table.description, dialect)}`;
                }
            } else if (table.description && dialect !== 'sqlite') {
                commentStatements.push(
                    this.commentStatement(dialect, tableName, null, table.description)
                );
            }

            createTable += ';\n';

            if (table.description) {
                // Prefix every line so a multi-line description cannot escape the comment
                statements.push(this.lineComments(table.description));
            }
            statements.push(createTable);
            if (mssql) statements.push('GO\n');
        });

        // Add foreign key constraints
        if (foreignKeys.length > 0 && dialect !== 'sqlite') {
            statements.push('\n-- Foreign Key Constraints\n');

            foreignKeys.forEach(fk => {
                statements.push(
                    `ALTER TABLE ${this.quoteIdentifier(fk.table, dialect)}\n  ADD ${this.foreignKeyClause(fk, dialect)};\n`
                );
            });
            if (mssql) statements.push('GO\n');
        }

        // Add descriptions as database comments (after the tables exist)
        if (commentStatements.length > 0) {
            statements.push('\n-- Descriptions\n');
            statements.push(...commentStatements);
            if (mssql) statements.push('GO\n');
        }

        // Add indexes; an FK whose columns lead one of the table's own indexes needs no other
        const covered = (table, columns) =>
            leadsIndex(
                columns,
                indexes.filter(ix => ix.table === table).map(ix => ix.index)
            );
        statements.push('\n-- Indexes for Foreign Keys\n');
        foreignKeys.forEach(fk => {
            const columns = fk.columns || [fk.column];
            if (covered(fk.table, columns)) return;
            const indexName = this.generateName('idx', fk.table, columns.join('_'));
            const indexColumns = columns.map(c => this.quoteIdentifier(c, dialect)).join(', ');
            const createIndex = `CREATE INDEX ${this.quoteIdentifier(indexName, dialect)} ON ${this.quoteIdentifier(fk.table, dialect)} (${indexColumns});`;
            statements.push(createIndex);
        });
        if (mssql && foreignKeys.length > 0) statements.push('GO');

        if (indexes.length > 0) {
            statements.push('\n-- Indexes\n');
            indexes.forEach(({ table, index }) => {
                statements.push(this.createIndexStatement(table, index, dialect));
            });
            if (mssql) statements.push('GO');
        }

        return statements.join('\n');
    }

    /**
     * PostgreSQL CREATE TYPE ... AS ENUM statement
     * @param {string} name - Enum name
     * @param {string[]} values - Enum values
     * @returns {string} Statement
     */
    createEnumStatement(name, values) {
        const list = values.map(v => this.sqlString(v, 'postgresql')).join(', ');
        return `CREATE TYPE ${this.quoteIdentifier(name, 'postgresql')} AS ENUM (${list});`;
    }

    /**
     * CHECK constraint that stands in for an enum column type in dialects without enums
     * (SQLite, SQL Server)
     * @param {Object} column - Column data
     * @param {Object} enums - The model's `enums`
     * @param {string} dialect - SQL dialect
     * @returns {string} ` CHECK (...)`, or '' if the column's type is not an enum
     */
    enumCheck(column, enums, dialect) {
        const values = enumValues(enums, column.type);
        if (!values || dialect === 'postgresql' || dialect === 'mysql') return '';
        const list = values.map(v => this.sqlString(v, dialect)).join(', ');
        return ` CHECK (${this.quoteIdentifier(column.name, dialect)} IN (${list}))`;
    }

    /**
     * Name of a table's index: its own `name`, else one generated from its columns
     * @param {string} table - Table name
     * @param {{columns: string[], unique?: boolean, name?: string}} index - indexes entry
     * @returns {string} Index name
     */
    indexName(table, index) {
        const prefix = index.unique ? 'uq' : 'idx';
        return index.name || this.generateName(prefix, table, index.columns.join('_'));
    }

    /**
     * Build a CREATE [UNIQUE] INDEX statement for a table's `indexes` entry
     * @param {string} table - Table name
     * @param {{columns: string[], unique?: boolean, name?: string}} index - indexes entry
     * @param {string} dialect - SQL dialect
     * @returns {string} Statement
     */
    createIndexStatement(table, index, dialect) {
        const q = id => this.quoteIdentifier(id, dialect);
        const columns = index.columns.map(q).join(', ');
        return `CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX ${q(this.indexName(table, index))} ON ${q(table)} (${columns});`;
    }

    /**
     * Every index generateSQL creates for one table: its `indexes` entries, then one per
     * foreign key whose columns don't lead one of those
     * @param {string} tableName - Table name
     * @param {Object} table - Table data
     * @returns {Array<{name: string, columns: string[], unique: boolean}>} Indexes
     */
    tableIndexSet(tableName, table) {
        const own = tableIndexes(table).map(ix => ({
            name: this.indexName(tableName, ix),
            columns: ix.columns,
            unique: ix.unique === true,
        }));
        const fkIndexes = tableForeignKeys(table)
            .filter(fk => !leadsIndex(fk.columns, own))
            .map(fk => ({
                name: this.generateName('idx', tableName, fk.columns.join('_')),
                columns: fk.columns,
                unique: false,
            }));
        return [...own, ...fkIndexes];
    }

    /**
     * Render text as `--` comment lines, prefixing every line so it cannot escape the comment
     * @param {string} text - Comment text
     * @param {string} indent - Optional indent for each line
     * @returns {string} Comment lines joined by newlines
     */
    lineComments(text, indent = '') {
        return String(text)
            .split(/\r\n|[\r\n]/)
            .map(line => `${indent}-- ${line}`)
            .join('\n');
    }

    /**
     * Render text as a quoted SQL string literal, collapsing newlines
     * @param {string} text - Literal value
     * @param {string} dialect - SQL dialect
     * @returns {string} Quoted literal
     */
    sqlString(text, dialect) {
        let value = String(text).replace(/\r\n|[\r\n]+/g, ' ');
        // MySQL treats backslash as an escape character inside string literals
        if (dialect === 'mysql') value = value.replace(/\\/g, '\\\\');
        value = value.replace(/'/g, "''");
        return dialect === 'sqlserver' ? `N'${value}'` : `'${value}'`;
    }

    /**
     * Render a column default as SQL. The YAML holds what SQL import stored: string literals
     * without their quotes, everything else (numbers, NULL, CURRENT_TIMESTAMP, now(), casts,
     * parenthesised expressions) as written. Expressions pass through; other text is quoted.
     * @param {*} value - The column's `default`
     * @param {string} type - The column's type, so '0' in a text column stays a string
     * @param {string} dialect - SQL dialect
     * @returns {string} SQL expression
     */
    sqlDefault(value, type, dialect) {
        const text = String(value).trim();
        const textual = /char|text|clob|string/i.test(String(type));
        const isNumber = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text);
        const isBoolean = /^(true|false)$/i.test(text);
        if (textual && (isNumber || isBoolean)) return this.sqlString(value, dialect);
        if (isBoolean && dialect === 'sqlserver') return /^true$/i.test(text) ? '1' : '0';
        // SQLite only accepts an expression default in parentheses
        if (dialect === 'sqlite' && this.isSingleCall(text)) return `(${text})`;
        if (
            isNumber ||
            isBoolean ||
            /^null$/i.test(text) ||
            /^(current_\w+|localtime(stamp)?)$/i.test(text) ||
            this.isSingleCall(text) ||
            this.isSingleCall(text, true) ||
            /^[NEBX]?'(?:[^']|'')*'(?:::\w+(?:\s+varying)?(?:\s*\([^)]*\))?(?:\[\])?)*$/i.test(text)
        ) {
            return text;
        }
        return this.sqlString(value, dialect);
    }

    /**
     * Whether text is one parenthesised group, optionally after a bare function name with no
     * space before the paren: `now()` and `(0)` qualify, `Pending (new)` and `f(a) and g(b)` do not.
     * @param {string} text
     * @param {boolean} [bare] - Require no function name (a plain parenthesised expression)
     * @returns {boolean}
     */
    isSingleCall(text, bare = false) {
        const start = text.indexOf('(');
        if (
            start < 0 ||
            !(bare ? start === 0 : start > 0 && /^[\w.$]+$/.test(text.slice(0, start)))
        ) {
            return false;
        }
        let depth = 0;
        for (let i = start; i < text.length; i++) {
            if (text[i] === '(') depth++;
            else if (text[i] === ')' && --depth === 0) return i === text.length - 1;
        }
        return false;
    }

    /**
     * Build a COMMENT ON (PostgreSQL) or sp_addextendedproperty (SQL Server) statement
     * @param {string} dialect - postgresql or sqlserver
     * @param {string} table - Table name
     * @param {string|null} column - Column name, or null for a table comment
     * @param {string} text - Description
     * @returns {string} Statement
     */
    commentStatement(dialect, table, column, text) {
        if (dialect === 'sqlserver') {
            const lit = v => this.sqlString(v, dialect);
            const level2 =
                column === null ? '' : `, @level2type = N'COLUMN', @level2name = ${lit(column)}`;
            return `EXEC sp_addextendedproperty @name = N'MS_Description', @value = ${lit(text)}, @level0type = N'SCHEMA', @level0name = N'dbo', @level1type = N'TABLE', @level1name = ${lit(table)}${level2};`;
        }
        const target =
            column === null
                ? `TABLE ${this.quoteIdentifier(table, dialect)}`
                : `COLUMN ${this.quoteIdentifier(table, dialect)}.${this.quoteIdentifier(column, dialect)}`;
        return `COMMENT ON ${target} IS ${this.sqlString(text, dialect)};`;
    }

    /**
     * Map a column type to SQL Server
     * @param {string} type - Source column type
     * @returns {string} SQL Server type
     */
    mapSqlServerType(type) {
        if (typeof type !== 'string') return type;
        const m = type
            .trim()
            .match(/^([A-Za-z_ ]+?)\s*(\(([^)]*)\))?\s*((?:UNSIGNED|ZEROFILL|\s)*)$/i);
        if (!m) return type;
        const base = m[1].trim().toUpperCase();
        const params = m[3];
        const sized = name =>
            params && /^\d+$/.test(params.trim()) && Number(params) <= 4000
                ? `${name}(${params.trim()})`
                : `${name}(MAX)`;
        switch (base) {
            case 'BOOLEAN':
            case 'BOOL':
            case 'BIT':
                return 'BIT';
            case 'TINYINT':
                return params === '1' ? 'BIT' : 'TINYINT';
            case 'MEDIUMINT':
            case 'INT':
            case 'INTEGER':
            case 'SERIAL':
                return 'INT';
            case 'BIGSERIAL':
                return 'BIGINT';
            case 'DATETIME':
            case 'TIMESTAMP':
                return 'DATETIME2';
            case 'TIMESTAMPTZ':
            case 'TIMESTAMP WITH TIME ZONE':
                return 'DATETIMEOFFSET';
            case 'VARCHAR':
            case 'CHARACTER VARYING':
            case 'NVARCHAR':
                return sized('NVARCHAR');
            case 'CHAR':
            case 'NCHAR':
                return params ? `NCHAR(${params})` : 'NCHAR(1)';
            case 'TEXT':
            case 'TINYTEXT':
            case 'MEDIUMTEXT':
            case 'LONGTEXT':
            case 'CLOB':
            case 'ENUM':
            case 'SET':
            case 'JSON':
            case 'JSONB':
                return 'NVARCHAR(MAX)';
            case 'BLOB':
            case 'TINYBLOB':
            case 'MEDIUMBLOB':
            case 'LONGBLOB':
            case 'BYTEA':
            case 'BINARY':
            case 'VARBINARY':
                return 'VARBINARY(MAX)';
            case 'DOUBLE':
            case 'DOUBLE PRECISION':
                return 'FLOAT';
            case 'UUID':
                return 'UNIQUEIDENTIFIER';
            default:
                return type.replace(/\s+(UNSIGNED|ZEROFILL)\b/gi, '').trim();
        }
    }

    /**
     * Build a named FOREIGN KEY constraint clause
     * @param {Object} fk - Foreign key entry: { table, column, refTable, refColumn }, or
     *     { table, columns, refTable, refColumns } for a composite key
     * @param {string} dialect - SQL dialect
     * @returns {string} Constraint clause
     */
    foreignKeyClause(fk, dialect) {
        const q = id => this.quoteIdentifier(id, dialect);
        // A composite key ({ columns, refColumns }) is named after all its columns
        const columns = fk.columns || [fk.column];
        const refColumns = fk.refColumns || [fk.refColumn];
        let clause = `CONSTRAINT ${q(this.generateName('fk', fk.table, columns.join('_')))}
  FOREIGN KEY (${columns.map(q).join(', ')})
  REFERENCES ${q(fk.refTable)} (${refColumns.map(q).join(', ')})`;
        if (fk.onDelete) clause += `\n  ON DELETE ${fk.onDelete}`;
        if (fk.onUpdate) clause += `\n  ON UPDATE ${fk.onUpdate}`;
        return clause;
    }

    /**
     * Map a (possibly MySQL-flavoured) column type to the target dialect
     * @param {string} type - Source column type
     * @param {string} dialect - SQL dialect
     * @param {Object} [enums] - The model's `enums`, for a type that names one
     * @returns {string} Dialect-appropriate type
     */
    mapType(type, dialect, enums) {
        const values = enumValues(enums, type);
        if (values) {
            if (dialect === 'postgresql') return this.quoteIdentifier(type, dialect);
            if (dialect === 'mysql') {
                return `ENUM(${values.map(v => this.sqlString(v, dialect)).join(', ')})`;
            }
            // No enum types: a string wide enough for every value, plus enumCheck's CHECK
            if (dialect === 'sqlite') return 'TEXT';
            return this.mapType(`VARCHAR(${Math.max(1, ...values.map(v => v.length))})`, dialect);
        }
        if (dialect === 'sqlserver') return this.mapSqlServerType(type);
        if (dialect === 'mysql' || typeof type !== 'string') return type;
        const m = type
            .trim()
            .match(/^([A-Za-z_ ]+?)\s*(\(([^)]*)\))?\s*((?:UNSIGNED|ZEROFILL|\s)*)$/i);
        if (!m) return type;
        const base = m[1].trim().toUpperCase();
        const params = m[3];
        const pg = dialect === 'postgresql';
        switch (base) {
            case 'TINYINT':
                return params === '1' ? 'BOOLEAN' : pg ? 'SMALLINT' : 'INTEGER';
            case 'MEDIUMINT':
            case 'INT':
            case 'INTEGER':
                return 'INTEGER';
            case 'SMALLINT':
            case 'BIGINT':
                return base;
            case 'DATETIME':
                return pg ? 'TIMESTAMP' : 'DATETIME';
            case 'TINYTEXT':
            case 'MEDIUMTEXT':
            case 'LONGTEXT':
            case 'ENUM':
            case 'SET':
                return 'TEXT';
            case 'TINYBLOB':
            case 'MEDIUMBLOB':
            case 'LONGBLOB':
            case 'BLOB':
            case 'BINARY':
            case 'VARBINARY':
                return pg ? 'BYTEA' : 'BLOB';
            case 'DOUBLE':
                return pg ? 'DOUBLE PRECISION' : 'REAL';
            case 'FLOAT':
                return 'REAL';
            default:
                // Keep length/precision for types such as VARCHAR(255), DECIMAL(10,2)
                return type.replace(/\s+(UNSIGNED|ZEROFILL)\b/gi, '').trim();
        }
    }

    /**
     * Quote identifier based on dialect
     * @param {string} identifier - Identifier to quote
     * @param {string} dialect - SQL dialect
     * @returns {string} Quoted identifier
     */
    quoteIdentifier(identifier, dialect) {
        switch (dialect) {
            case 'mysql':
                return `\`${String(identifier).replace(/`/g, '``')}\``;
            case 'sqlserver':
                return `[${String(identifier).replace(/]/g, ']]')}]`;
            case 'postgresql':
            case 'sqlite':
                return `"${String(identifier).replace(/"/g, '""')}"`;
            default:
                return identifier;
        }
    }

    /**
     * Build a safe constraint/index name: [A-Za-z0-9_] only, capped at 63 chars
     * (PostgreSQL limit), with a short hash of the raw parts so distinct inputs
     * stay distinct after sanitising/truncating.
     * @param {string} prefix - Name prefix (fk, idx)
     * @param {string} table - Table name
     * @param {string} column - Column name
     * @returns {string} Safe identifier
     */
    generateName(prefix, table, column) {
        const raw = `${prefix}_${table}_${column}`;
        const clean = raw.replace(/[^A-Za-z0-9_]/g, '_');
        if (clean === raw && raw.length <= 63) return raw;
        let hash = 5381;
        for (let i = 0; i < raw.length; i++) {
            hash = ((hash * 33) ^ raw.charCodeAt(i)) >>> 0;
        }
        return `${clean.slice(0, 54)}_${hash.toString(16).padStart(8, '0')}`;
    }

    /**
     * Get auto increment syntax for dialect
     * @param {string} dialect - SQL dialect
     * @returns {string} Auto increment syntax
     */
    getAutoIncrementSyntax(dialect) {
        switch (dialect) {
            case 'mysql':
                return ' AUTO_INCREMENT';
            case 'postgresql':
                return ' GENERATED ALWAYS AS IDENTITY';
            case 'sqlite':
                return ' AUTOINCREMENT';
            case 'sqlserver':
                return ' IDENTITY(1,1)';
            default:
                return '';
        }
    }

    /**
     * Export as JSON
     * @param {Object} data - Diagram data
     * @param {string} filename - Output filename
     * @returns {boolean} Success status
     */
    exportAsJSON(data, filename = 'er-diagram.json') {
        try {
            const json = JSON.stringify(data, null, 2);
            downloadFile(json, filename, 'application/json');
            showToast('JSON exported successfully!', 'success');
            return true;
        } catch (error) {
            console.error('Error exporting JSON:', error);
            showToast('Failed to export JSON: ' + error.message, 'error');
            return false;
        }
    }

    /**
     * Export YAML data
     * @param {string} yamlText - YAML text
     * @param {string} filename - Output filename
     * @returns {boolean} Success status
     */
    exportAsYAML(yamlText, filename = 'er-diagram.yaml') {
        try {
            downloadFile(yamlText, filename, 'text/yaml');
            showToast('YAML exported successfully!', 'success');
            return true;
        } catch (error) {
            console.error('Error exporting YAML:', error);
            showToast('Failed to export YAML: ' + error.message, 'error');
            return false;
        }
    }

    /**
     * Export shareable URL with embedded data. The data is deflate-compressed,
     * base64url-encoded and placed in the URL fragment so it is never sent to servers.
     * @param {string} yamlText - YAML text
     * @returns {Promise<string|null>} Shareable URL
     */
    async generateShareableURL(yamlText) {
        try {
            const bytes = await pipeThrough(
                new TextEncoder().encode(yamlText),
                new CompressionStream('deflate-raw')
            );
            let binary = '';
            bytes.forEach(b => (binary += String.fromCharCode(b)));
            const encoded = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
            const url = new URL(window.location.href);
            url.search = '';
            url.hash = 'data=' + encoded;
            return url.toString();
        } catch (error) {
            console.error('Error generating shareable URL:', error);
            return null;
        }
    }

    /**
     * Load data from shareable URL
     * Reads the #data= fragment, falling back to the legacy ?data= query parameter.
     * @returns {Promise<string|null>} YAML text or null
     */
    async loadFromShareableURL() {
        try {
            const fragment = new URLSearchParams(window.location.hash.slice(1)).get('data');
            if (fragment) {
                const binary = atob(fragment.replace(/-/g, '+').replace(/_/g, '/'));
                const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
                const inflated = await pipeThrough(bytes, new DecompressionStream('deflate-raw'));
                return new TextDecoder().decode(inflated);
            }
            const legacy = new URLSearchParams(window.location.search).get('data');
            if (legacy) {
                return decodeURIComponent(atob(legacy));
            }
            return null;
        } catch (error) {
            console.error('Error loading from shareable URL:', error);
            return null;
        }
    }
}

// Create singleton instance
export const exportManager = new ExportManager();
