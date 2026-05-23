// Export functionality for ER Diagram Viewer

import { showToast, downloadFile } from './utils.js?v=20260523-2';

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
     * Export diagram as PNG image
     * @param {string} filename - Output filename
     * @returns {Promise<boolean>} Success status
     */
    async exportAsPNG(filename = 'er-diagram.png') {
        try {
            // Check if html2canvas is available
            if (typeof html2canvas === 'undefined') {
                showToast('PNG export requires html2canvas library', 'error');
                return false;
            }

            showToast('Generating PNG...', 'info', 2000);

            const canvas = await html2canvas(this.canvasElement, {
                backgroundColor: getComputedStyle(document.body).getPropertyValue('--bg-primary'),
                scale: 2, // Higher quality
                logging: false
            });

            canvas.toBlob(blob => {
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = filename;
                link.click();
                URL.revokeObjectURL(url);
                showToast('PNG exported successfully!', 'success');
            });

            return true;
        } catch (error) {
            console.error('Error exporting PNG:', error);
            showToast('Failed to export PNG: ' + error.message, 'error');
            return false;
        }
    }

    /**
     * Export diagram as SVG
     * @param {string} filename - Output filename
     * @returns {boolean} Success status
     */
    exportAsSVG(filename = 'er-diagram.svg') {
        try {
            // Clone the SVG element
            const svgClone = this.svgElement.cloneNode(true);

            // Get all table elements
            const tables = this.canvasElement.querySelectorAll('.table');
            const tableGroups = this.canvasElement.querySelectorAll('.table-group');

            // Create a container SVG
            const containerSVG = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            containerSVG.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
            containerSVG.setAttribute('width', '100%');
            containerSVG.setAttribute('height', '100%');

            // Get bounding box
            const bbox = this.calculateBoundingBox();
            containerSVG.setAttribute('viewBox', `${bbox.x} ${bbox.y} ${bbox.width} ${bbox.height}`);

            // Add styles
            const styleElement = document.createElementNS('http://www.w3.org/2000/svg', 'style');
            styleElement.textContent = this.getInlineStyles();
            containerSVG.appendChild(styleElement);

            // Add connections
            containerSVG.appendChild(svgClone.querySelector('defs').cloneNode(true));
            const paths = svgClone.querySelectorAll('path, text');
            paths.forEach(path => containerSVG.appendChild(path.cloneNode(true)));

            // Convert HTML tables to SVG
            tableGroups.forEach(group => {
                const groupSVG = this.convertGroupToSVG(group);
                containerSVG.appendChild(groupSVG);
            });

            tables.forEach(table => {
                const tableSVG = this.convertTableToSVG(table);
                containerSVG.appendChild(tableSVG);
            });

            // Serialize and download
            const serializer = new XMLSerializer();
            const svgString = serializer.serializeToString(containerSVG);
            const formatted = this.formatSVG(svgString);

            downloadFile(formatted, filename, 'image/svg+xml');
            showToast('SVG exported successfully!', 'success');

            return true;
        } catch (error) {
            console.error('Error exporting SVG:', error);
            showToast('Failed to export SVG: ' + error.message, 'error');
            return false;
        }
    }

    /**
     * Convert HTML table element to SVG
     * @param {HTMLElement} table - Table element
     * @returns {SVGElement} SVG representation
     */
    convertTableToSVG(table) {
        const rect = table.getBoundingClientRect();
        const canvasRect = this.canvasElement.getBoundingClientRect();

        const x = rect.left - canvasRect.left;
        const y = rect.top - canvasRect.top;

        const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        group.setAttribute('transform', `translate(${x}, ${y})`);

        // Table background
        const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        bg.setAttribute('width', rect.width);
        bg.setAttribute('height', rect.height);
        bg.setAttribute('fill', 'var(--bg-table)');
        bg.setAttribute('stroke', 'var(--border-color)');
        bg.setAttribute('stroke-width', '2');
        bg.setAttribute('rx', '8');
        group.appendChild(bg);

        // Table name
        const tableName = table.getAttribute('data-table-name');
        const nameText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        nameText.setAttribute('x', '15');
        nameText.setAttribute('y', '25');
        nameText.setAttribute('fill', 'var(--text-primary)');
        nameText.setAttribute('font-weight', 'bold');
        nameText.setAttribute('font-size', '16');
        nameText.textContent = tableName;
        group.appendChild(nameText);

        // Fields
        const fields = table.querySelectorAll('.field');
        let yOffset = 50;

        fields.forEach(field => {
            const fieldName = field.querySelector('.field-name').textContent;
            const fieldType = field.querySelector('.field-type')?.textContent || '';

            const fieldText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            fieldText.setAttribute('x', '15');
            fieldText.setAttribute('y', yOffset);
            fieldText.setAttribute('fill', 'var(--text-primary)');
            fieldText.setAttribute('font-size', '13');
            fieldText.textContent = `${fieldName}: ${fieldType}`;
            group.appendChild(fieldText);

            yOffset += 25;
        });

        return group;
    }

    /**
     * Convert HTML group element to SVG
     * @param {HTMLElement} group - Group element
     * @returns {SVGElement} SVG representation
     */
    convertGroupToSVG(group) {
        const rect = group.getBoundingClientRect();
        const canvasRect = this.canvasElement.getBoundingClientRect();

        const x = rect.left - canvasRect.left;
        const y = rect.top - canvasRect.top;

        const svgGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        svgGroup.setAttribute('transform', `translate(${x}, ${y})`);

        // Group background
        const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        bg.setAttribute('width', rect.width);
        bg.setAttribute('height', rect.height);
        bg.setAttribute('fill', 'var(--bg-group)');
        bg.setAttribute('stroke', group.style.borderColor || 'var(--group-border)');
        bg.setAttribute('stroke-width', '2');
        bg.setAttribute('stroke-dasharray', '5,5');
        bg.setAttribute('rx', '12');
        svgGroup.appendChild(bg);

        // Group title
        const groupName = group.getAttribute('data-group-name');
        const titleText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        titleText.setAttribute('x', '15');
        titleText.setAttribute('y', '25');
        titleText.setAttribute('fill', 'var(--text-primary)');
        titleText.setAttribute('font-weight', 'bold');
        titleText.setAttribute('font-size', '14');
        titleText.textContent = groupName;
        svgGroup.appendChild(titleText);

        return svgGroup;
    }

    /**
     * Calculate bounding box of all elements
     * @returns {Object} Bounding box {x, y, width, height}
     */
    calculateBoundingBox() {
        const tables = this.canvasElement.querySelectorAll('.table, .table-group');
        if (tables.length === 0) {
            return { x: 0, y: 0, width: 800, height: 600 };
        }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

        tables.forEach(table => {
            const rect = table.getBoundingClientRect();
            const canvasRect = this.canvasElement.getBoundingClientRect();

            const x = rect.left - canvasRect.left;
            const y = rect.top - canvasRect.top;

            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x + rect.width);
            maxY = Math.max(maxY, y + rect.height);
        });

        const padding = 50;
        return {
            x: minX - padding,
            y: minY - padding,
            width: maxX - minX + padding * 2,
            height: maxY - minY + padding * 2
        };
    }

    /**
     * Get inline styles for SVG export
     * @returns {string} CSS styles
     */
    getInlineStyles() {
        return `
            text {
                font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            }
            .cardinality-text {
                font-size: 12px;
            }
        `;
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
     * @param {string} dialect - SQL dialect (postgresql, mysql, sqlite)
     * @param {string} filename - Output filename
     * @returns {boolean} Success status
     */
    exportAsSQL(data, dialect = 'postgresql', filename = 'schema.sql') {
        try {
            if (!data || !data.tables) {
                showToast('No data to export', 'error');
                return false;
            }

            const sql = this.generateSQL(data.tables, dialect);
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
     * @returns {string} SQL DDL
     */
    generateSQL(tables, dialect) {
        const statements = [];
        const foreignKeys = [];

        statements.push(`-- Generated SQL Schema (${dialect})`);
        statements.push(`-- Generated on: ${new Date().toLocaleString()}\n`);

        // Create tables
        Object.keys(tables).forEach(tableName => {
            const table = tables[tableName];
            let createTable = `CREATE TABLE ${this.quoteIdentifier(tableName, dialect)} (\n`;

            const columns = [];
            const primaryKeys = [];

            if (table.columns) {
                table.columns.forEach(column => {
                    let columnDef = `  ${this.quoteIdentifier(column.name, dialect)} ${column.type}`;

                    // Handle auto increment
                    if (column.auto_increment) {
                        columnDef += this.getAutoIncrementSyntax(dialect);
                    }

                    // Handle unique
                    if (column.unique) {
                        columnDef += ' UNIQUE';
                    }

                    // Handle not null (for primary keys)
                    if (column.primary_key) {
                        columnDef += ' NOT NULL';
                        primaryKeys.push(column.name);
                    }

                    columns.push(columnDef);

                    // Store foreign keys for later
                    if (column.foreign_key) {
                        foreignKeys.push({
                            table: tableName,
                            column: column.name,
                            refTable: column.foreign_key.table,
                            refColumn: column.foreign_key.column
                        });
                    }
                });
            }

            createTable += columns.join(',\n');

            // Add primary key constraint
            if (primaryKeys.length > 0) {
                createTable += `,\n  PRIMARY KEY (${primaryKeys.map(pk => this.quoteIdentifier(pk, dialect)).join(', ')})`;
            }

            createTable += '\n)';

            // Add table options for MySQL
            if (dialect === 'mysql') {
                createTable += ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
            }

            createTable += ';\n';

            if (table.description) {
                statements.push(`-- ${table.description}`);
            }
            statements.push(createTable);
        });

        // Add foreign key constraints
        if (foreignKeys.length > 0) {
            statements.push('\n-- Foreign Key Constraints\n');

            foreignKeys.forEach((fk, index) => {
                const alterTable = `ALTER TABLE ${this.quoteIdentifier(fk.table, dialect)}
  ADD CONSTRAINT fk_${fk.table}_${fk.column}
  FOREIGN KEY (${this.quoteIdentifier(fk.column, dialect)})
  REFERENCES ${this.quoteIdentifier(fk.refTable, dialect)} (${this.quoteIdentifier(fk.refColumn, dialect)})
  ON DELETE CASCADE
  ON UPDATE CASCADE;`;

                statements.push(alterTable + '\n');
            });
        }

        // Add indexes
        statements.push('\n-- Indexes for Foreign Keys\n');
        foreignKeys.forEach(fk => {
            const createIndex = `CREATE INDEX idx_${fk.table}_${fk.column} ON ${this.quoteIdentifier(fk.table, dialect)} (${this.quoteIdentifier(fk.column, dialect)});`;
            statements.push(createIndex);
        });

        return statements.join('\n');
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
                return `\`${identifier}\``;
            case 'postgresql':
                return `"${identifier}"`;
            case 'sqlite':
                return `"${identifier}"`;
            default:
                return identifier;
        }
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
     * Export shareable URL with embedded data
     * @param {string} yamlText - YAML text
     * @returns {string} Shareable URL
     */
    generateShareableURL(yamlText) {
        try {
            const compressed = btoa(encodeURIComponent(yamlText));
            const url = new URL(window.location.href);
            url.searchParams.set('data', compressed);
            return url.toString();
        } catch (error) {
            console.error('Error generating shareable URL:', error);
            return null;
        }
    }

    /**
     * Load data from shareable URL
     * @returns {string|null} YAML text or null
     */
    loadFromShareableURL() {
        try {
            const params = new URLSearchParams(window.location.search);
            const compressed = params.get('data');
            if (compressed) {
                return decodeURIComponent(atob(compressed));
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
