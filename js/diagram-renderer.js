// Diagram Renderer for ER Diagram Viewer

import { CONFIG } from './config.js';
import { createSVGElement, escapeHtml } from './utils.js';
import { layoutEngine } from './layout-engine.js';

/**
 * Diagram Renderer class for creating and managing visual elements
 */
export class DiagramRenderer {
    constructor() {
        this.canvas = null;
        this.svgLayer = null;
        this.tables = new Map();
        this.relationships = [];
        this.tableGroups = new Map();
        this.isDetailedView = true;
        this.renderSettings = {
            isDetailedView: true,
            columnDisplayMode: 'all',
            maxVisibleColumns: 10
        };
    }

    /**
     * Initialize renderer with canvas element
     * @param {HTMLElement} canvasElement - Canvas container element
     */
    init(canvasElement) {
        this.canvas = canvasElement;
        this.createSVGLayer();
    }

    /**
     * Create SVG layer for connections
     */
    createSVGLayer() {
        const svg = createSVGElement('svg', {
            id: 'connections',
            style: 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 1; pointer-events: none;'
        });

        // Create defs for markers
        const defs = createSVGElement('defs');

        // Arrow marker
        const arrowMarker = createSVGElement('marker', {
            id: 'arrowhead',
            markerWidth: '10',
            markerHeight: '7',
            refX: '9',
            refY: '3.5',
            orient: 'auto'
        });
        const arrowPolygon = createSVGElement('polygon', {
            points: '0 0, 10 3.5, 0 7',
            fill: 'var(--connection-color)'
        });
        arrowMarker.appendChild(arrowPolygon);
        defs.appendChild(arrowMarker);

        // One-to-one marker
        const oneMarker = createSVGElement('marker', {
            id: 'one',
            markerWidth: '15',
            markerHeight: '10',
            refX: '12',
            refY: '5',
            orient: 'auto'
        });
        const line1 = createSVGElement('line', {
            x1: '0', y1: '0', x2: '0', y2: '10',
            stroke: 'var(--connection-color)',
            'stroke-width': '2'
        });
        const line2 = createSVGElement('line', {
            x1: '5', y1: '0', x2: '5', y2: '10',
            stroke: 'var(--connection-color)',
            'stroke-width': '2'
        });
        oneMarker.appendChild(line1);
        oneMarker.appendChild(line2);
        defs.appendChild(oneMarker);

        // Many marker
        const manyMarker = createSVGElement('marker', {
            id: 'many',
            markerWidth: '15',
            markerHeight: '15',
            refX: '12',
            refY: '7.5',
            orient: 'auto'
        });
        const manyPolygon = createSVGElement('polygon', {
            points: '0 0, 10 7.5, 0 15',
            fill: 'none',
            stroke: 'var(--connection-color)',
            'stroke-width': '2'
        });
        manyMarker.appendChild(manyPolygon);
        defs.appendChild(manyMarker);

        svg.appendChild(defs);
        this.svgLayer = svg;
    }

    /**
     * Clear canvas and reset
     */
    clear() {
        if (this.canvas) {
            this.canvas.innerHTML = '';
            this.createSVGLayer();
            this.canvas.appendChild(this.svgLayer);
        }
        this.tables.clear();
        this.relationships = [];
        this.tableGroups.clear();
    }

    /**
     * Render complete diagram
     * @param {Object} data - Parsed YAML data
     * @param {Object} positions - Calculated positions
     */
    render(data, positions, settings = {}) {
        this.clear();

        this.renderSettings = this.normalizeRenderSettings(settings);
        this.isDetailedView = this.renderSettings.isDetailedView;

        // Extract relationships first
        this.extractRelationships(data.tables);

        // Render groups first (behind tables)
        if (data.groups) {
            this.renderGroups(data.groups, positions, data.tables);
        }

        // Render tables
        Object.keys(data.tables).forEach(tableName => {
            const tableData = data.tables[tableName];
            const position = positions[tableName] || { x: 0, y: 0 };
            this.renderTable(tableName, tableData, position);
        });

        // After tables are rendered, refit group boxes to actual DOM sizes
        if (data.groups) {
            setTimeout(() => this.refitGroups(data.groups, positions), 50);
        }

        // Render relationships respecting line style and cardinality settings
        setTimeout(() => {
            this.renderRelationships(this.renderSettings.lineStyle, this.renderSettings.showCardinality);
        }, 100);
    }

    /**
     * Normalize runtime render settings
     * @param {Object} settings - User settings
     * @returns {Object} Normalized settings
     */
    normalizeRenderSettings(settings) {
        const maxVisible = Number.parseInt(settings.maxVisibleColumns, 10);
        return {
            isDetailedView: settings.isDetailedView !== false,
            lineStyle: settings.lineStyle || 'curved',
            showCardinality: settings.showCardinality !== false,
            columnDisplayMode: settings.columnDisplayMode === 'key-ref-only' ? 'key-ref-only' : 'all',
            maxVisibleColumns: Number.isFinite(maxVisible) && maxVisible > 0 ? maxVisible : 10,
        };
    }

    /**
     * Resolve effective table view settings by combining global and per-table values
     * @param {Object} tableData - Table data
     * @returns {Object} Effective settings
     */
    resolveTableViewSettings(tableData) {
        const tableView = tableData.view || {};
        const mode = tableView.column_mode || this.renderSettings.columnDisplayMode;
        const parsedLimit = Number.parseInt(tableView.max_visible_columns, 10);
        const maxVisibleColumns = Number.isFinite(parsedLimit) && parsedLimit > 0
            ? parsedLimit
            : this.renderSettings.maxVisibleColumns;

        return {
            columnMode: mode === 'key-ref-only' ? 'key-ref-only' : 'all',
            maxVisibleColumns,
            modeOverride: tableView.column_mode || null,
            maxVisibleOverride: Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : null
        };
    }

    /**
     * Filter table columns according to display mode
     * @param {Array} columns - Source columns
     * @param {string} columnMode - all | key-ref-only
     * @returns {Object} Filter result
     */
    filterColumns(columns, columnMode) {
        if (columnMode !== 'key-ref-only') {
            return {
                visibleColumns: columns,
                hiddenByModeCount: 0
            };
        }

        const visibleColumns = columns.filter(column => column.primary_key || column.foreign_key);
        return {
            visibleColumns,
            hiddenByModeCount: Math.max(0, columns.length - visibleColumns.length)
        };
    }

    /**
     * Extract relationships from table data
     * @param {Object} tables - Tables data
     */
    extractRelationships(tables) {
        this.relationships = [];

        Object.keys(tables).forEach(tableName => {
            const tableData = tables[tableName];
            if (tableData.columns) {
                tableData.columns.forEach(column => {
                    if (column.foreign_key) {
                        this.relationships.push({
                            from: tableName,
                            to: column.foreign_key.table,
                            fromField: column.name,
                            toField: column.foreign_key.column,
                            cardinality: column.foreign_key.cardinality || 'many-to-one'
                        });
                    }
                });
            }
        });
    }

    /**
     * Render table groups
     * @param {Object} groups - Groups data
     * @param {Object} positions - Table positions
     * @param {Object} tablesData - Tables data
     */
    renderGroups(groups, positions, tablesData) {
        Object.keys(groups).forEach(groupKey => {
            const groupData = groups[groupKey];
            if (groupData.tables && groupData.tables.length > 0) {
                const bounds = layoutEngine.calculateGroupBounds(
                    groupData.tables,
                    positions,
                    tablesData
                );

                const groupElement = this.createGroupElement(groupData, bounds);
                this.canvas.appendChild(groupElement);
                this.tableGroups.set(groupKey, {
                    element: groupElement,
                    data: groupData,
                    bounds
                });
            }
        });
    }

    /**
     * Refit group boxes to actual rendered table sizes
     * @param {Object} groups - Groups data
     * @param {Object} positions - Table positions
     */
    refitGroups(groups, positions) {
        const canvasRect = this.canvas.getBoundingClientRect();
        Object.keys(groups).forEach(groupKey => {
            const groupData = groups[groupKey];
            const groupInfo = this.tableGroups.get(groupKey);
            if (!groupInfo || !groupData.tables || groupData.tables.length === 0) return;

            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            groupData.tables.forEach(tableName => {
                const tableInfo = this.tables.get(tableName);
                if (!tableInfo) return;
                const el = tableInfo.element;
                const rect = el.getBoundingClientRect();
                const x = rect.left - canvasRect.left;
                const y = rect.top - canvasRect.top;
                minX = Math.min(minX, x);
                minY = Math.min(minY, y);
                maxX = Math.max(maxX, x + rect.width);
                maxY = Math.max(maxY, y + rect.height);
            });

            if (minX === Infinity) return;

            const padding = 40;
            const titleHeight = 35; // space for the group title above
            const el = groupInfo.element;
            el.style.left = `${minX - padding}px`;
            el.style.top = `${minY - padding - titleHeight}px`;
            el.style.width = `${maxX - minX + padding * 2}px`;
            el.style.height = `${maxY - minY + padding * 2 + titleHeight}px`;
        });
    }

    /**
     * Create group container element
     * @param {Object} groupData - Group data
     * @param {Object} bounds - Bounding box
     * @returns {HTMLElement} Group element
     */
    createGroupElement(groupData, bounds) {
        const group = document.createElement('div');
        group.className = 'table-group';
        group.style.left = `${bounds.x}px`;
        group.style.top = `${bounds.y}px`;
        group.style.width = `${bounds.width}px`;
        group.style.height = `${bounds.height}px`;
        group.style.borderColor = groupData.color || 'var(--group-border)';
        group.setAttribute('data-group-name', groupData.name);

        const title = document.createElement('div');
        title.className = 'group-title';
        title.textContent = groupData.name;
        title.style.backgroundColor = groupData.color || 'var(--group-border)';

        const dragHandle = document.createElement('div');
        dragHandle.className = 'group-drag-handle';
        dragHandle.textContent = '⋮⋮';
        title.appendChild(dragHandle);

        group.appendChild(title);

        return group;
    }

    /**
     * Render a single table
     * @param {string} tableName - Table name
     * @param {Object} tableData - Table data
     * @param {Object} position - Position {x, y}
     */
    renderTable(tableName, tableData, position) {
        const viewSettings = this.resolveTableViewSettings(tableData);
        const sourceColumns = tableData.columns || [];
        const { visibleColumns, hiddenByModeCount } = this.filterColumns(sourceColumns, viewSettings.columnMode);

        const table = document.createElement('div');
        table.className = 'table';
        if (!this.isDetailedView) {
            table.classList.add('simple-view');
        }
        table.style.left = `${position.x}px`;
        table.style.top = `${position.y}px`;
        table.setAttribute('data-table-name', tableName);
        table.setAttribute('tabindex', '0');
        table.setAttribute('role', 'article');
        table.setAttribute('aria-label', `Table: ${tableName}`);

        // Create header
        const header = document.createElement('div');
        header.className = 'table-header';

        const nameEl = document.createElement('strong');
        nameEl.textContent = tableName;
        header.appendChild(nameEl);

        // Per-table view controls (persisted by app to YAML)
        const controls = document.createElement('div');
        controls.className = 'table-header-controls';

        const modeBtn = document.createElement('button');
        modeBtn.className = 'table-control-btn table-column-mode-btn';
        modeBtn.type = 'button';
        modeBtn.textContent = viewSettings.modeOverride
            ? (viewSettings.columnMode === 'key-ref-only' ? 'Cols: Key' : 'Cols: All')
            : 'Cols: Auto';
        modeBtn.title = 'Cycle column mode: auto, all, key/ref only';
        modeBtn.setAttribute('aria-label', `Cycle column mode for ${tableName}`);
        modeBtn.onclick = (e) => {
            e.stopPropagation();
            table.dispatchEvent(new CustomEvent('er:table-view-change', {
                bubbles: true,
                detail: {
                    tableName,
                    setting: 'column_mode',
                    action: 'cycle'
                }
            }));
        };
        controls.appendChild(modeBtn);

        const limitBtn = document.createElement('button');
        limitBtn.className = 'table-control-btn table-column-limit-btn';
        limitBtn.type = 'button';
        limitBtn.textContent = viewSettings.maxVisibleOverride
            ? `Top: ${viewSettings.maxVisibleColumns}`
            : 'Top: Auto';
        limitBtn.title = 'Set per-table top visible column count (scroll for more)';
        limitBtn.setAttribute('aria-label', `Set max visible columns for ${tableName}`);
        limitBtn.onclick = (e) => {
            e.stopPropagation();
            const current = viewSettings.maxVisibleOverride || '';
            const input = window.prompt('Enter top visible columns for this table. Leave blank for global default.', current);
            if (input === null) return;

            const normalized = input.trim();
            if (!normalized) {
                table.dispatchEvent(new CustomEvent('er:table-view-change', {
                    bubbles: true,
                    detail: {
                        tableName,
                        setting: 'max_visible_columns',
                        value: null
                    }
                }));
                return;
            }

            const parsed = Number.parseInt(normalized, 10);
            if (!Number.isFinite(parsed) || parsed <= 0) {
                return;
            }

            table.dispatchEvent(new CustomEvent('er:table-view-change', {
                bubbles: true,
                detail: {
                    tableName,
                    setting: 'max_visible_columns',
                    value: parsed
                }
            }));
        };
        controls.appendChild(limitBtn);

        header.appendChild(controls);

        if (tableData.description) {
            const descEl = document.createElement('div');
            descEl.style.fontSize = '0.85em';
            descEl.style.fontWeight = 'normal';
            descEl.style.opacity = '0.8';
            descEl.style.marginTop = '4px';
            descEl.textContent = tableData.description;
            header.appendChild(descEl);
        }

        // View toggle button
        const toggleBtn = document.createElement('button');
        toggleBtn.className = 'table-view-toggle';
        toggleBtn.setAttribute('aria-label', 'Toggle detailed view');
        toggleBtn.onclick = (e) => {
            e.stopPropagation();
            table.classList.toggle('simple-view');
        };
        header.appendChild(toggleBtn);

        table.appendChild(header);

        // Create body
        const body = document.createElement('div');
        body.className = 'table-body';

        if (visibleColumns.length > 0) {
            visibleColumns.forEach(column => {
                const field = this.createFieldElement(column, tableName);
                body.appendChild(field);
            });
        }

        table.appendChild(body);

        // Add to canvas
        this.canvas.appendChild(table);

        this.applyBodyScrollLimit(body, viewSettings.maxVisibleColumns, visibleColumns.length);
        this.appendColumnVisibilityHint(table, {
            mode: viewSettings.columnMode,
            hiddenByModeCount,
            maxVisibleColumns: viewSettings.maxVisibleColumns,
            visibleCount: visibleColumns.length
        });

        // Store reference
        this.tables.set(tableName, {
            element: table,
            data: tableData,
            position
        });

        return table;
    }

    /**
     * Limit visible rows by capping table body height and enabling scrollbar.
     * @param {HTMLElement} body - Table body element
     * @param {number} maxVisibleColumns - Number of visible rows before scrolling
     * @param {number} visibleCount - Rendered rows count
     */
    applyBodyScrollLimit(body, maxVisibleColumns, visibleCount) {
        body.classList.remove('scroll-limited');
        body.style.maxHeight = '400px';

        if (!Number.isFinite(maxVisibleColumns) || maxVisibleColumns <= 0 || visibleCount <= maxVisibleColumns) {
            return;
        }

        const rows = Array.from(body.querySelectorAll('.field'));
        let targetHeight = 0;

        for (let index = 0; index < Math.min(maxVisibleColumns, rows.length); index++) {
            targetHeight += rows[index].offsetHeight || 34;
        }

        body.classList.add('scroll-limited');
        body.style.maxHeight = `${Math.max(targetHeight, 120)}px`;
    }

    /**
     * Add visibility hint text for filtered or scroll-limited columns.
     * @param {HTMLElement} table - Table element
     * @param {Object} hintInfo - Hint data
     */
    appendColumnVisibilityHint(table, hintInfo) {
        const { mode, hiddenByModeCount, maxVisibleColumns, visibleCount } = hintInfo;
        const hintParts = [];

        if (mode === 'key-ref-only' && hiddenByModeCount > 0) {
            hintParts.push(`${hiddenByModeCount} non-key columns hidden`);
        }

        if (visibleCount > maxVisibleColumns) {
            hintParts.push(`showing top ${maxVisibleColumns} with scroll`);
        }

        if (hintParts.length === 0) return;

        const hint = document.createElement('div');
        hint.className = 'table-scroll-hint';
        hint.textContent = hintParts.join(' | ');
        table.appendChild(hint);
    }

    /**
     * Create field element
     * @param {Object} column - Column data
     * @param {string} tableName - Table name
     * @returns {HTMLElement} Field element
     */
    createFieldElement(column, tableName) {
        const field = document.createElement('div');
        field.className = 'field';
        field.setAttribute('data-field', column.name);
        field.setAttribute('data-table', tableName);

        // Field name
        const nameSpan = document.createElement('span');
        nameSpan.className = 'field-name';
        nameSpan.textContent = column.name;

        // Add PK/FK icons
        if (column.primary_key) {
            const pkIcon = document.createElement('span');
            pkIcon.className = 'pk-icon';
            pkIcon.title = 'Primary Key';
            nameSpan.appendChild(pkIcon);
        }

        if (column.foreign_key) {
            const fkIcon = document.createElement('span');
            fkIcon.className = 'fk-icon';
            fkIcon.title = `Foreign Key -> ${column.foreign_key.table}.${column.foreign_key.column}`;
            nameSpan.appendChild(fkIcon);
        }

        field.appendChild(nameSpan);

        // Field type
        if (column.type) {
            const typeSpan = document.createElement('span');
            typeSpan.className = 'field-type';
            typeSpan.textContent = column.type;
            field.appendChild(typeSpan);
        }

        // Field description
        if (column.description) {
            const descSpan = document.createElement('div');
            descSpan.className = 'field-description';
            descSpan.textContent = column.description;
            field.appendChild(descSpan);
        }

        return field;
    }

    /**
     * Render all relationships
     * @param {string} lineStyle - Line style (curved, orthogonal, straight)
     * @param {boolean} showCardinality - Show cardinality labels
     */
    renderRelationships(lineStyle = 'curved', showCardinality = true) {
        // Clear existing connections
        const existingPaths = this.svgLayer.querySelectorAll('path, text');
        existingPaths.forEach(el => el.remove());

        this.relationships.forEach(rel => {
            const fromTable = this.tables.get(rel.from);
            const toTable = this.tables.get(rel.to);

            if (!fromTable || !toTable) return;

            const path = this.createConnectionPath(
                fromTable.element,
                toTable.element,
                rel,
                lineStyle
            );

            this.svgLayer.appendChild(path);

            if (showCardinality) {
                this.addCardinalityLabels(path, rel);
            }
        });
    }

    /**
     * Create connection path between tables at column level
     * @param {HTMLElement} fromEl - Source table element
     * @param {HTMLElement} toEl - Target table element
     * @param {Object} relationship - Relationship data
     * @param {string} lineStyle - Line style
     * @returns {SVGElement} Path element
     */
    createConnectionPath(fromEl, toEl, relationship, lineStyle) {
        const canvasRect = this.canvas.getBoundingClientRect();

        // Find the specific field elements
        const fromField = fromEl.querySelector(`.field[data-field="${relationship.fromField}"]`);
        const toField = toEl.querySelector(`.field[data-field="${relationship.toField}"]`);

        const fromRect = fromEl.getBoundingClientRect();
        const toRect = toEl.getBoundingClientRect();

        // Calculate connection points at field level
        const points = this.calculateFieldConnectionPoints(
            fromRect, toRect, fromField, toField, canvasRect
        );

        // Create path based on style
        let pathData;
        switch (lineStyle) {
            case 'straight':
                pathData = `M ${points.from.x} ${points.from.y} L ${points.to.x} ${points.to.y}`;
                break;
            case 'orthogonal':
            case 'orthogonal-sharp':
                pathData = this.createOrthogonalPath(points.from, points.to, lineStyle === 'orthogonal');
                break;
            case 'curved':
            default:
                pathData = this.createCurvedPath(points.from, points.to);
                break;
        }

        const path = createSVGElement('path', {
            d: pathData,
            class: `connection-line ${lineStyle}`,
            stroke: 'var(--connection-color)',
            'stroke-width': '2',
            fill: 'none',
            'marker-end': 'url(#arrowhead)',
            'data-from': relationship.from,
            'data-to': relationship.to,
            'data-from-field': relationship.fromField,
            'data-to-field': relationship.toField,
            style: 'pointer-events: stroke; cursor: pointer;'
        });

        // Add hover effect — highlight both the line and the related fields
        path.addEventListener('mouseenter', () => {
            path.setAttribute('stroke-width', '3');
            path.style.filter = 'drop-shadow(0 0 4px var(--connection-color))';
            if (fromField) fromField.style.background = 'var(--bg-secondary)';
            if (toField) toField.style.background = 'var(--bg-secondary)';
        });

        path.addEventListener('mouseleave', () => {
            path.setAttribute('stroke-width', '2');
            path.style.filter = 'none';
            if (fromField) fromField.style.background = '';
            if (toField) toField.style.background = '';
        });

        return path;
    }

    /**
     * Calculate connection points anchored to specific field rows
     * @param {DOMRect} fromTableRect - Source table bounding rect
     * @param {DOMRect} toTableRect - Target table bounding rect
     * @param {HTMLElement|null} fromField - Source field element
     * @param {HTMLElement|null} toField - Target field element
     * @param {DOMRect} canvasRect - Canvas bounding rect
     * @returns {Object} Connection points {from, to}
     */
    calculateFieldConnectionPoints(fromTableRect, toTableRect, fromField, toField, canvasRect) {
        // Get Y center of each field, falling back to table center
        const fromFieldY = fromField
            ? (fromField.getBoundingClientRect().top + fromField.getBoundingClientRect().height / 2) - canvasRect.top
            : (fromTableRect.top - canvasRect.top + fromTableRect.height / 2);

        const toFieldY = toField
            ? (toField.getBoundingClientRect().top + toField.getBoundingClientRect().height / 2) - canvasRect.top
            : (toTableRect.top - canvasRect.top + toTableRect.height / 2);

        // Table edges in canvas coordinates
        const fromLeft = fromTableRect.left - canvasRect.left;
        const fromRight = fromLeft + fromTableRect.width;
        const toLeft = toTableRect.left - canvasRect.left;
        const toRight = toLeft + toTableRect.width;

        // Determine which side to connect from (left or right edge of each table)
        const fromCenterX = fromLeft + fromTableRect.width / 2;
        const toCenterX = toLeft + toTableRect.width / 2;

        let fromPoint, toPoint;

        if (fromCenterX < toCenterX) {
            // From table is to the left → connect right edge to left edge
            fromPoint = { x: fromRight, y: fromFieldY };
            toPoint = { x: toLeft, y: toFieldY };
        } else {
            // From table is to the right → connect left edge to right edge
            fromPoint = { x: fromLeft, y: fromFieldY };
            toPoint = { x: toRight, y: toFieldY };
        }

        return { from: fromPoint, to: toPoint };
    }

    /**
     * Create curved path
     * @param {Object} from - Start point
     * @param {Object} to - End point
     * @returns {string} SVG path data
     */
    createCurvedPath(from, to) {
        const dx = to.x - from.x;
        const absDx = Math.abs(dx);
        const direction = dx >= 0 ? 1 : -1;
        const curve = Math.max(30, Math.min(180, absDx * 0.45));

        const c1x = from.x + direction * curve;
        const c2x = to.x - direction * curve;

        return `M ${from.x} ${from.y} C ${c1x} ${from.y}, ${c2x} ${to.y}, ${to.x} ${to.y}`;
    }

    /**
     * Create orthogonal path
     * @param {Object} from - Start point
     * @param {Object} to - End point
     * @param {boolean} rounded - Use rounded corners
     * @returns {string} SVG path data
     */
    createOrthogonalPath(from, to, rounded = true) {
        const midX = (from.x + to.x) / 2;
        const startToMid = Math.abs(midX - from.x);
        const midToEnd = Math.abs(to.x - midX);
        const verticalRun = Math.abs(to.y - from.y);

        if (!rounded) {
            const midY = (from.y + to.y) / 2;
            return `M ${from.x} ${from.y} L ${from.x} ${midY} L ${to.x} ${midY} L ${to.x} ${to.y}`;
        }

        const radius = Math.min(10, startToMid / 2, midToEnd / 2, verticalRun / 2);
        if (!Number.isFinite(radius) || radius < 1) {
            const midY = (from.y + to.y) / 2;
            return `M ${from.x} ${from.y} L ${from.x} ${midY} L ${to.x} ${midY} L ${to.x} ${to.y}`;
        }

        const dirX1 = Math.sign(midX - from.x) || 1;
        const dirX2 = Math.sign(to.x - midX) || 1;
        const dirY = Math.sign(to.y - from.y) || 1;

        return `M ${from.x} ${from.y} L ${midX - dirX1 * radius} ${from.y} Q ${midX} ${from.y} ${midX} ${from.y + dirY * radius} L ${midX} ${to.y - dirY * radius} Q ${midX} ${to.y} ${midX + dirX2 * radius} ${to.y} L ${to.x} ${to.y}`;
    }

    /**
     * Add cardinality labels to connection
     * @param {SVGElement} path - Connection path
     * @param {Object} relationship - Relationship data
     */
    addCardinalityLabels(path, relationship) {
        const pathLength = path.getTotalLength();
        const startPoint = path.getPointAtLength(20);
        const endPoint = path.getPointAtLength(pathLength - 20);

        const cardinality = relationship.cardinality || 'many-to-one';
        const parts = cardinality.split('-');

        // Start label
        if (parts[0]) {
            const startLabel = createSVGElement('text', {
                x: startPoint.x,
                y: startPoint.y - 5,
                class: 'cardinality-text',
                fill: 'var(--connection-color)',
                'font-size': '12',
                'text-anchor': 'middle'
            });
            startLabel.textContent = parts[0] === 'one' ? '1' : '*';
            this.svgLayer.appendChild(startLabel);
        }

        // End label
        if (parts[2]) {
            const endLabel = createSVGElement('text', {
                x: endPoint.x,
                y: endPoint.y - 5,
                class: 'cardinality-text',
                fill: 'var(--connection-color)',
                'font-size': '12',
                'text-anchor': 'middle'
            });
            endLabel.textContent = parts[2] === 'one' ? '1' : '*';
            this.svgLayer.appendChild(endLabel);
        }
    }

    /**
     * Set view mode
     * @param {boolean} isDetailed - Detailed view mode
     */
    setViewMode(isDetailed) {
        this.isDetailedView = isDetailed;
        this.tables.forEach(table => {
            if (isDetailed) {
                table.element.classList.remove('simple-view');
            } else {
                table.element.classList.add('simple-view');
            }
        });
    }

    /**
     * Highlight tables and their relationships
     * @param {string} tableName - Table to highlight
     */
    highlightTable(tableName) {
        // Reset all highlights
        this.tables.forEach(table => {
            table.element.style.opacity = '0.3';
        });

        const paths = this.svgLayer.querySelectorAll('path');
        paths.forEach(path => {
            path.style.opacity = '0.2';
        });

        // Highlight selected table
        const selectedTable = this.tables.get(tableName);
        if (selectedTable) {
            selectedTable.element.style.opacity = '1';

            // Highlight related tables and connections
            paths.forEach(path => {
                const from = path.getAttribute('data-from');
                const to = path.getAttribute('data-to');

                if (from === tableName || to === tableName) {
                    path.style.opacity = '1';
                    path.setAttribute('stroke-width', '3');

                    const relatedTable = from === tableName ? to : from;
                    const related = this.tables.get(relatedTable);
                    if (related) {
                        related.element.style.opacity = '1';
                    }
                }
            });
        }
    }

    /**
     * Clear highlights
     */
    clearHighlights() {
        this.tables.forEach(table => {
            table.element.style.opacity = '1';
        });

        const paths = this.svgLayer.querySelectorAll('path');
        paths.forEach(path => {
            path.style.opacity = '1';
            path.setAttribute('stroke-width', '2');
        });
    }
}

// Create singleton instance
export const diagramRenderer = new DiagramRenderer();
