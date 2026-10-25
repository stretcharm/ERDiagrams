// Diagram Renderer for ER Diagram Viewer

import { CONFIG } from './config.js?v=20261006-4';
import {
    createSVGElement,
    rectanglesOverlap,
    parseColor,
    pickTextColor,
    tableForeignKeys,
    tableIndexes,
    enumValues,
} from './utils.js?v=20261024-175-2';
import { layoutEngine } from './layout-engine.js?v=20261024-175-2';

// Schedule fn after the browser has performed DOM layout (double-rAF).
const afterLayout = fn => requestAnimationFrame(() => requestAnimationFrame(fn));

/**
 * Identify one FK connection (FK table/column → referenced table/column) for setNeighbourFilter.
 * @returns {string} Key
 */
export const edgeKey = (from, fromField, to, toField) =>
    JSON.stringify([from, fromField, to, toField]);

// Coarse routing-grid cell size, in px: fine enough to find gaps between
// tables, coarse enough to keep the lattice small for 100+ table diagrams.
const ROUTING_GRID_CELL = 14;
// Target cell count across the diagram's longer dimension. The actual cell
// size is whichever of this or ROUTING_GRID_CELL is coarser, so small/normal
// diagrams keep full 14px precision while very large ones scale the grid
// down to keep A* search work bounded.
const ROUTING_GRID_TARGET_SPAN_CELLS = 220;
// Surcharge added when a candidate lattice edge was already used by an
// earlier connection this render pass, so parallel edges between the same
// tables fan out into adjacent lanes instead of overlapping exactly.
const LANE_PENALTY = 24;
// How far (in px) a dock point is allowed to search for an alternate grid
// cell with a clear connector bend, when the nearest cell's bend is blocked.
const DOCK_SEARCH_REACH_PX = 600;
// A run of consecutive route segments each shorter than this many grid cells
// is treated as a stair-step artifact of lattice A* (which has no bend cost
// and weaves freely among equal-cost routes). String-pulling flattens such
// runs even when that costs a little soft-obstacle penalty — a straight line
// grazing a group border reads far better than a staircase next to it.
const STAIRCASE_MAX_SEGMENT_CELLS = 3;

// Binary min-heap keyed on `f` (A* f-score). Used by shortestPath.
export class MinHeap {
    constructor() {
        this.h = [];
    }
    push(item) {
        this.h.push(item);
        let i = this.h.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (this.h[p].f <= this.h[i].f) break;
            [this.h[p], this.h[i]] = [this.h[i], this.h[p]];
            i = p;
        }
    }
    pop() {
        const top = this.h[0];
        const last = this.h.pop();
        if (this.h.length > 0) {
            this.h[0] = last;
            let i = 0;
            for (;;) {
                let s = i;
                const l = 2 * i + 1,
                    r = 2 * i + 2;
                if (l < this.h.length && this.h[l].f < this.h[s].f) s = l;
                if (r < this.h.length && this.h[r].f < this.h[s].f) s = r;
                if (s === i) break;
                [this.h[i], this.h[s]] = [this.h[s], this.h[i]];
                i = s;
            }
        }
        return top;
    }
    get size() {
        return this.h.length;
    }
}

/**
 * Diagram Renderer class for creating and managing visual elements
 */
export class DiagramRenderer {
    constructor() {
        this.canvas = null;
        this.svgLayer = null;
        this.tables = new Map();
        this.relationships = [];
        // The model's `enums`, so an enum column's type shows its values
        this.enums = null;
        // Active search filters, re-applied after every renderRelationships
        this._highlightedTable = null;
        this._neighbourSet = null;
        this._neighbourEdgeKeys = null;
        // Schema diff marks ({ tables, columns }), re-applied whenever a table is rendered
        this._diffMarks = null;
        // Search column matches ({ table: Set<column name> }), re-applied whenever a table is rendered
        this._columnMatches = null;
        this.tableGroups = new Map();
        this.isDetailedView = true;
        this.renderSettings = {
            isDetailedView: true,
            columnDisplayMode: 'all',
            maxVisibleColumns: 10,
        };
        this.connectorEgressGap = 20;
        this.selfLoopOffset = 40;
        this._collapsedTableToGroup = {};
        // Routing caches built once per renderRelationships call
        this._routingObstacles = null;
        this._routingSoftObstacles = null;
        this._routingGrid = null;
        // Lattice edges already used by a connection this render pass, so
        // later parallel connections get nudged onto an adjacent lane.
        this._usedGridEdges = new Set();
        // Virtualization: when active, this.tables holds metadata for every
        // table but only mounts a DOM element for those near the viewport.
        this.virtualizationActive = false;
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
            style: 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; overflow: visible; z-index: 1; pointer-events: none;',
        });

        // Create defs for markers
        const defs = createSVGElement('defs');

        // Arrow marker (compact so it sits inside the egress gap)
        const arrowMarker = createSVGElement('marker', {
            id: 'arrowhead',
            markerWidth: '7',
            markerHeight: '5',
            refX: '6.5',
            refY: '2.5',
            orient: 'auto',
        });
        const arrowPolygon = createSVGElement('polygon', {
            points: '0 0, 7 2.5, 0 5',
            fill: 'var(--connection-color)',
        });
        arrowMarker.appendChild(arrowPolygon);
        defs.appendChild(arrowMarker);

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
        this._collapsedTableToGroup = {};
        this._routingObstacles = null;
        this._routingSoftObstacles = null;
        this._routingGrid = null;
        this._usedGridEdges = new Set();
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
        this.enums = data.enums;

        // Extract relationships first
        this.extractRelationships(data.tables);

        // Focus/solo mode: render only the selected group
        if (settings.focusedGroup && data.groups?.[settings.focusedGroup]) {
            this.virtualizationActive = false;
            this.renderFocusMode(data, positions, settings.focusedGroup);
            return;
        }

        // Table focus mode: render only the focused table and its neighbours, no groups
        if (settings.focusedTables) {
            this.virtualizationActive = false;
            settings.focusedTables.forEach(tableName => {
                if (!data.tables[tableName]) return;
                this.renderTable(
                    tableName,
                    data.tables[tableName],
                    positions[tableName] || { x: 0, y: 0 }
                );
            });
            afterLayout(() => {
                this.renderRelationships(
                    this.renderSettings.lineStyle,
                    this.renderSettings.showCardinality
                );
            });
            return;
        }

        const tableCount = Object.keys(data.tables).length;
        this.virtualizationActive =
            CONFIG.PERFORMANCE.VIRTUAL_RENDERING ||
            tableCount > CONFIG.PERFORMANCE.VIRTUAL_RENDERING_THRESHOLD;
        const viewportRect = this.virtualizationActive ? settings.viewportRect : null;
        if (viewportRect) this._lastViewportRect = viewportRect;

        const collapsedGroups = settings.collapsedGroups || {};

        const groups = data.groups ? this.claimGroupTables(data.groups) : data.groups;

        // Build collapsed-table lookup for renderRelationships to filter intra-group edges
        if (groups) {
            Object.keys(groups).forEach(gKey => {
                if (collapsedGroups[gKey]) {
                    (groups[gKey].tables || []).forEach(t => {
                        this._collapsedTableToGroup[t] = gKey;
                    });
                }
            });
        }

        // Render groups (collapsed → compact node; expanded → full box)
        if (groups) {
            this.renderGroups(groups, positions, data.tables, collapsedGroups);
        }

        // Render tables, skipping those inside collapsed groups
        Object.keys(data.tables).forEach(tableName => {
            if (this._collapsedTableToGroup[tableName]) return;
            const tableData = data.tables[tableName];
            const position = positions[tableName] || { x: 0, y: 0 };

            if (viewportRect) {
                const dimensions = layoutEngine.getTableDimensions(tableName, tableData);
                const tableRect = {
                    x: position.x,
                    y: position.y,
                    width: dimensions.width,
                    height: dimensions.height,
                };
                if (!rectanglesOverlap(tableRect, this._expandRect(viewportRect))) {
                    // Off-screen: register metadata only, defer DOM mount until it pans into view
                    this.tables.set(tableName, {
                        element: null,
                        data: tableData,
                        position,
                        dimensions,
                    });
                    return;
                }
            }

            this.renderTable(tableName, tableData, position);
        });

        // Refit only expanded group boxes
        if (groups) {
            const expandedGroups = {};
            Object.keys(groups).forEach(gKey => {
                if (!collapsedGroups[gKey]) expandedGroups[gKey] = groups[gKey];
            });
            if (Object.keys(expandedGroups).length > 0) {
                afterLayout(() => this.refitGroups(expandedGroups));
            }
        }

        afterLayout(() => {
            this.renderRelationships(
                this.renderSettings.lineStyle,
                this.renderSettings.showCardinality
            );
        });
    }

    renderFocusMode(data, positions, focusedGroupKey) {
        const groupData = data.groups[focusedGroupKey];
        const groupTables = new Set(groupData.tables || []);

        // Build a map of table → group name for stub labels
        const tableToGroupName = {};
        if (data.groups) {
            Object.keys(data.groups).forEach(gKey => {
                (data.groups[gKey].tables || []).forEach(tName => {
                    tableToGroupName[tName] = data.groups[gKey].name || gKey;
                });
            });
        }

        // Render just the focused group box
        const singleGroup = { [focusedGroupKey]: groupData };
        this.renderGroups(singleGroup, positions, data.tables);

        // Render focused group's tables
        groupTables.forEach(tableName => {
            if (!data.tables[tableName]) return;
            this.renderTable(
                tableName,
                data.tables[tableName],
                positions[tableName] || { x: 0, y: 0 }
            );
        });

        afterLayout(() => this.refitGroups(singleGroup));

        // Collect outside tables referenced by cross-group relationships
        const stubsNeeded = new Set();
        this.relationships.forEach(rel => {
            const fromIn = groupTables.has(rel.from);
            const toIn = groupTables.has(rel.to);
            if (fromIn && !toIn) stubsNeeded.add(rel.to);
            if (!fromIn && toIn) stubsNeeded.add(rel.from);
        });

        // Place stub nodes to the right of focused tables
        let maxX = 0,
            minY = Infinity;
        groupTables.forEach(t => {
            const p = positions[t] || { x: 0, y: 0 };
            maxX = Math.max(maxX, p.x + 280);
            minY = Math.min(minY, p.y);
        });
        if (!Number.isFinite(minY)) minY = 100;

        let stubY = minY;
        stubsNeeded.forEach(tableName => {
            const groupName = tableToGroupName[tableName];
            const label = groupName ? `${tableName}\n(${groupName})` : tableName;
            this.renderStubNode(tableName, label, { x: maxX + 80, y: stubY });
            stubY += 76;
        });

        afterLayout(() => {
            this.renderRelationships(
                this.renderSettings.lineStyle,
                this.renderSettings.showCardinality
            );
        });
    }

    renderStubNode(tableName, label, position) {
        const stub = document.createElement('div');
        stub.className = 'table stub-node';
        stub.style.left = `${position.x}px`;
        stub.style.top = `${position.y}px`;
        stub.setAttribute('data-table-name', tableName);

        const lines = label.split('\n');
        const header = document.createElement('div');
        header.className = 'table-header stub-header';
        const nameEl = document.createElement('strong');
        nameEl.textContent = lines[0];
        header.appendChild(nameEl);
        if (lines[1]) {
            const sub = document.createElement('div');
            sub.className = 'table-header-description';
            sub.style.fontSize = '0.75rem';
            sub.style.opacity = '0.8';
            sub.textContent = lines[1];
            header.appendChild(sub);
        }
        stub.appendChild(header);
        this.canvas.appendChild(stub);

        // Register under real name so renderRelationships can draw lines to it
        this.tables.set(tableName, { element: stub, data: {}, position });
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
            columnDisplayMode:
                settings.columnDisplayMode === 'key-ref-only' ? 'key-ref-only' : 'all',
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
        const detailMode = tableView.detail_mode || 'auto';
        const maxVisibleColumns =
            Number.isFinite(parsedLimit) && parsedLimit > 0
                ? parsedLimit
                : this.renderSettings.maxVisibleColumns;
        const effectiveDetailed =
            detailMode === 'simple'
                ? false
                : detailMode === 'detailed'
                  ? true
                  : this.renderSettings.isDetailedView;

        return {
            columnMode: mode === 'key-ref-only' ? 'key-ref-only' : 'all',
            maxVisibleColumns,
            isDetailedView: effectiveDetailed,
            detailMode,
            modeOverride: tableView.column_mode || null,
            maxVisibleOverride:
                Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : null,
        };
    }

    /**
     * Filter table columns according to display mode
     * @param {Array} columns - Source columns
     * @param {string} columnMode - all | key-ref-only
     * @param {Map} [compositeFkColumns] - Columns in a table-level (composite) FK, which count as FK columns
     * @returns {Object} Filter result
     */
    filterColumns(columns, columnMode, compositeFkColumns = new Map()) {
        if (columnMode !== 'key-ref-only') {
            return {
                visibleColumns: columns,
                hiddenByModeCount: 0,
            };
        }

        const visibleColumns = columns.filter(
            column =>
                column.primary_key || column.foreign_key || compositeFkColumns.has(column.name)
        );
        return {
            visibleColumns,
            hiddenByModeCount: Math.max(0, columns.length - visibleColumns.length),
        };
    }

    /**
     * Extract relationships from table data
     * @param {Object} tables - Tables data
     */
    extractRelationships(tables) {
        this.relationships = [];

        // One connector per FK; a composite FK is anchored at its first column pair
        Object.keys(tables).forEach(tableName => {
            tableForeignKeys(tables[tableName]).forEach(fk => {
                this.relationships.push({
                    from: tableName,
                    to: fk.refTable,
                    fromField: fk.columns[0],
                    toField: fk.refColumns[0],
                    cardinality: fk.cardinality || 'many-to-one',
                });
            });
        });
    }

    /**
     * Columns that take part in a table-level (composite) FK, each mapped to the
     * "table.column" it references, for the FK icon and key-ref-only filtering.
     * @param {Object} tableData - Table data
     * @returns {Map<string, string>} Column name → referenced "table.column"
     */
    compositeFkColumns(tableData) {
        const map = new Map();
        tableForeignKeys(tableData)
            .filter(fk => fk.tableLevel)
            .forEach(fk => {
                fk.columns.forEach((name, i) => {
                    map.set(name, `${fk.refTable}.${fk.refColumns[i]}`);
                });
            });
        return map;
    }

    /**
     * Render table groups
     * @param {Object} groups - Groups data
     * @param {Object} positions - Table positions
     * @param {Object} tablesData - Tables data
     */
    renderGroups(groups, positions, tablesData, collapsedGroups = {}) {
        Object.keys(groups).forEach(groupKey => {
            const groupData = groups[groupKey];
            if (!groupData.tables || groupData.tables.length === 0) return;

            if (collapsedGroups[groupKey]) {
                this.renderCollapsedGroupNode(groupKey, groupData, positions);
            } else {
                const bounds = layoutEngine.calculateGroupBounds(
                    groupData.tables,
                    positions,
                    tablesData
                );
                const groupElement = this.createGroupElement(groupData, bounds);
                groupElement.setAttribute('data-group-key', groupKey);
                this.canvas.appendChild(groupElement);
                this.tableGroups.set(groupKey, {
                    element: groupElement,
                    data: groupData,
                    bounds,
                });
            }
        });
    }

    renderCollapsedGroupNode(groupKey, groupData, positions) {
        const memberTables = groupData.tables || [];

        // Position at the top-left corner of where member tables sit
        let minX = Infinity,
            minY = Infinity;
        memberTables.forEach(t => {
            const p = positions[t];
            if (p) {
                minX = Math.min(minX, p.x);
                minY = Math.min(minY, p.y);
            }
        });
        const pos = {
            x: Number.isFinite(minX) ? minX : 100,
            y: Number.isFinite(minY) ? minY : 100,
        };

        const node = document.createElement('div');
        node.className = 'table-group table-group-collapsed';
        node.style.left = `${pos.x}px`;
        node.style.top = `${pos.y}px`;
        node.style.borderColor = groupData.color || 'var(--group-border)';
        node.setAttribute('data-group-key', groupKey);
        node.setAttribute('data-group-name', groupData.name || groupKey);

        const titleColor = groupData.color || 'var(--group-border)';
        const textColor = this.getContrastingTextColor(titleColor);

        const header = document.createElement('div');
        header.className = 'group-title group-collapsed-header';
        header.style.backgroundColor = titleColor;
        header.style.color = textColor;

        const expandBtn = document.createElement('button');
        expandBtn.className = 'group-collapse-btn';
        expandBtn.type = 'button';
        expandBtn.textContent = '▶';
        expandBtn.title = 'Expand group';
        expandBtn.setAttribute('aria-label', `Expand group ${groupData.name || groupKey}`);
        expandBtn.style.color = textColor;
        header.appendChild(expandBtn);

        const nameSpan = document.createElement('span');
        nameSpan.textContent = groupData.name || groupKey;
        header.appendChild(nameSpan);

        const badge = document.createElement('span');
        badge.className = 'group-collapsed-badge';
        badge.textContent = String(memberTables.length);
        badge.title = `${memberTables.length} table${memberTables.length === 1 ? '' : 's'}`;
        header.appendChild(badge);

        node.appendChild(header);
        this.canvas.appendChild(node);

        this.tableGroups.set(groupKey, {
            element: node,
            data: groupData,
            bounds: { x: pos.x, y: pos.y, width: 240, height: 48 },
            collapsed: true,
        });

        // Register member tables → collapsed node so renderRelationships routes correctly
        memberTables.forEach(tableName => {
            this.tables.set(tableName, {
                element: node,
                data: {},
                position: pos,
                collapsedGroup: groupKey,
            });
        });
    }

    /**
     * A table listed in several groups belongs only to the first one listed (same rule
     * as the layout), so it counts toward just that group's box.
     * @param {Object} groups - YAML groups
     * @returns {Object} Groups with each table kept only in its first group
     */
    claimGroupTables(groups) {
        const claimed = new Set();
        const result = {};
        Object.keys(groups).forEach(gKey => {
            const tables = (groups[gKey].tables || []).filter(t => !claimed.has(t));
            tables.forEach(t => claimed.add(t));
            result[gKey] = { ...groups[gKey], tables };
        });
        return result;
    }

    /**
     * Refit group boxes to actual rendered table sizes
     * @param {Object} groups - Groups data
     */
    refitGroups(groups) {
        // Claim among the groups actually drawn (focus mode draws only one), as render() does
        groups = this.claimGroupTables(
            Object.fromEntries(Object.entries(groups).filter(([k]) => this.tableGroups.has(k)))
        );
        // Use canvas-local coordinates (offsetLeft/Top) rather than screen-space
        // getBoundingClientRect, which is incorrect when canvas zoom/pan is non-identity.
        Object.keys(groups).forEach(groupKey => {
            const groupData = groups[groupKey];
            const groupInfo = this.tableGroups.get(groupKey);
            if (!groupInfo || !groupData.tables || groupData.tables.length === 0) return;

            let minX = Infinity,
                minY = Infinity,
                maxX = -Infinity,
                maxY = -Infinity;
            groupData.tables.forEach(tableName => {
                const rect = this.getTableRect(tableName);
                if (!rect) return;
                const x = rect.x;
                const y = rect.y;
                const w = rect.width || 280;
                const h = rect.height || 120;
                if (!Number.isFinite(x) || !Number.isFinite(y)) return;
                minX = Math.min(minX, x);
                minY = Math.min(minY, y);
                maxX = Math.max(maxX, x + w);
                maxY = Math.max(maxY, y + h);
            });

            if (minX === Infinity) return;

            const padding = 55;
            const titleHeight = 38; // space for the group title above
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
        const titleColor = groupData.color || 'var(--group-border)';
        title.style.backgroundColor = titleColor;
        title.style.color = this.getContrastingTextColor(titleColor);

        const dragHandle = document.createElement('div');
        dragHandle.className = 'group-drag-handle';
        dragHandle.textContent = '⋮⋮';
        dragHandle.style.color = title.style.color;
        title.appendChild(dragHandle);

        const focusBtn = document.createElement('button');
        focusBtn.className = 'group-focus-btn';
        focusBtn.type = 'button';
        focusBtn.textContent = '⊙';
        focusBtn.title = 'Focus on this group';
        focusBtn.setAttribute('aria-label', `Focus on group ${groupData.name}`);
        focusBtn.style.color = title.style.color;
        title.appendChild(focusBtn);

        const collapseBtn = document.createElement('button');
        collapseBtn.className = 'group-collapse-btn';
        collapseBtn.type = 'button';
        collapseBtn.textContent = '▼';
        collapseBtn.title = 'Collapse group';
        collapseBtn.setAttribute('aria-label', `Collapse group ${groupData.name}`);
        collapseBtn.style.color = title.style.color;
        title.appendChild(collapseBtn);

        const fitBtn = document.createElement('button');
        fitBtn.className = 'group-fit-btn';
        fitBtn.type = 'button';
        fitBtn.textContent = '⊡';
        fitBtn.title = 'Fit view to group';
        fitBtn.setAttribute('aria-label', `Fit "${groupData.name}" to screen`);
        fitBtn.style.color = title.style.color;
        title.appendChild(fitBtn);

        // Group edit controls, shown on hover/focus; the app writes them to the YAML
        const actions = document.createElement('span');
        actions.className = 'group-actions';
        const renameBtn = document.createElement('button');
        renameBtn.className = 'group-rename-btn';
        renameBtn.type = 'button';
        renameBtn.textContent = '✎';
        renameBtn.title = 'Rename group';
        renameBtn.setAttribute('aria-label', `Rename group ${groupData.name}`);
        actions.appendChild(renameBtn);

        const colorInput = document.createElement('input');
        colorInput.className = 'group-color-input';
        colorInput.type = 'color';
        colorInput.value = this.toHexColor(titleColor);
        colorInput.title = 'Change group colour';
        colorInput.setAttribute('aria-label', `Change colour of group ${groupData.name}`);
        actions.appendChild(colorInput);

        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'group-delete-btn';
        deleteBtn.type = 'button';
        deleteBtn.textContent = '×';
        deleteBtn.title = 'Delete group (its tables stay)';
        deleteBtn.setAttribute('aria-label', `Delete group ${groupData.name}`);
        actions.appendChild(deleteBtn);
        actions.querySelectorAll('button').forEach(btn => {
            btn.style.color = title.style.color;
        });
        title.appendChild(actions);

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
        const compositeFkColumns = this.compositeFkColumns(tableData);
        // Column name → descriptions of the indexes it takes part in, for the IX badge
        const indexedColumns = new Map();
        tableIndexes(tableData).forEach(ix => {
            const text = `${ix.unique ? 'Unique index' : 'Index'}${ix.name ? ` ${ix.name}` : ''} (${ix.columns.join(', ')})`;
            ix.columns.forEach(name => {
                indexedColumns.set(name, [...(indexedColumns.get(name) || []), text]);
            });
        });
        const { visibleColumns, hiddenByModeCount } = this.filterColumns(
            sourceColumns,
            viewSettings.columnMode,
            compositeFkColumns
        );

        const table = document.createElement('div');
        table.className = 'table';
        if (!viewSettings.isDetailedView) {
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

        // Header top row: name + icon controls
        const headerRow = document.createElement('div');
        headerRow.className = 'table-header-row';

        const nameEl = document.createElement('strong');
        nameEl.textContent = tableName;
        headerRow.appendChild(nameEl);

        // Per-table view controls (persisted by app to YAML)
        const controls = document.createElement('div');
        controls.className = 'table-header-controls';

        // View toggle
        const toggleBtn = document.createElement('button');
        toggleBtn.className = 'table-control-btn table-view-toggle';
        toggleBtn.type = 'button';
        toggleBtn.textContent = '◧';
        toggleBtn.title = 'Toggle detailed/simple view (rows with/without type and description)';
        toggleBtn.setAttribute('aria-label', 'Toggle detailed view');
        toggleBtn.onclick = e => {
            e.stopPropagation();
            table.dispatchEvent(
                new CustomEvent('er:table-view-change', {
                    bubbles: true,
                    detail: {
                        tableName,
                        setting: 'detail_mode',
                    },
                })
            );
        };
        controls.appendChild(toggleBtn);

        const modeBtn = document.createElement('button');
        modeBtn.className = 'table-control-btn table-column-mode-btn';
        modeBtn.type = 'button';
        modeBtn.textContent = viewSettings.modeOverride
            ? viewSettings.columnMode === 'key-ref-only'
                ? '🔑'
                : '◉'
            : '⊚';
        modeBtn.title = 'Cycle column visibility: auto → all → key/ref only';
        modeBtn.setAttribute('aria-label', `Cycle column mode for ${tableName}`);
        modeBtn.onclick = e => {
            e.stopPropagation();
            table.dispatchEvent(
                new CustomEvent('er:table-view-change', {
                    bubbles: true,
                    detail: {
                        tableName,
                        setting: 'column_mode',
                        action: 'cycle',
                    },
                })
            );
        };
        controls.appendChild(modeBtn);

        const limitBtn = document.createElement('button');
        limitBtn.className = 'table-control-btn table-column-limit-btn';
        limitBtn.type = 'button';
        limitBtn.textContent = viewSettings.maxVisibleOverride
            ? `${viewSettings.maxVisibleColumns}`
            : '#';
        limitBtn.title =
            'Set per-table max visible rows (#). Click to enter a number or clear for global default.';
        limitBtn.setAttribute('aria-label', `Set max visible columns for ${tableName}`);
        limitBtn.onclick = e => {
            e.stopPropagation();
            const current = viewSettings.maxVisibleOverride || '';
            const input = window.prompt(
                'Max visible rows for this table (blank = global default):',
                current
            );
            if (input === null) return;

            const normalized = input.trim();
            if (!normalized) {
                table.dispatchEvent(
                    new CustomEvent('er:table-view-change', {
                        bubbles: true,
                        detail: {
                            tableName,
                            setting: 'max_visible_columns',
                            value: null,
                        },
                    })
                );
                return;
            }

            const parsed = Number.parseInt(normalized, 10);
            if (!Number.isFinite(parsed) || parsed <= 0) {
                return;
            }

            table.dispatchEvent(
                new CustomEvent('er:table-view-change', {
                    bubbles: true,
                    detail: {
                        tableName,
                        setting: 'max_visible_columns',
                        value: parsed,
                    },
                })
            );
        };
        controls.appendChild(limitBtn);

        const addColumnBtn = document.createElement('button');
        addColumnBtn.className = 'table-control-btn table-add-column-btn';
        addColumnBtn.type = 'button';
        addColumnBtn.textContent = '+';
        addColumnBtn.title = 'Add a column (written to the YAML)';
        addColumnBtn.setAttribute('aria-label', `Add a column to ${tableName}`);
        addColumnBtn.onclick = e => {
            e.stopPropagation();
            table.dispatchEvent(
                new CustomEvent('er:column-edit', {
                    bubbles: true,
                    detail: { action: 'add', tableName },
                })
            );
        };
        controls.appendChild(addColumnBtn);

        const focusBtn = document.createElement('button');
        focusBtn.className = 'table-control-btn table-focus-btn';
        focusBtn.type = 'button';
        focusBtn.textContent = '⊙';
        focusBtn.title = 'Focus on this table and its directly linked tables';
        focusBtn.setAttribute('aria-label', `Focus on table ${tableName}`);
        focusBtn.onclick = e => {
            e.stopPropagation();
            table.dispatchEvent(
                new CustomEvent('er:table-focus', { bubbles: true, detail: { tableName } })
            );
        };
        controls.appendChild(focusBtn);

        headerRow.appendChild(controls);
        header.appendChild(headerRow);

        // Description row below name (if present)
        if (tableData.description) {
            const descEl = document.createElement('div');
            descEl.className = 'table-header-description';
            descEl.textContent = tableData.description;
            header.appendChild(descEl);
        }

        // Table edit controls, shown above the header on hover/focus; the app writes them to the YAML
        const tableActions = document.createElement('span');
        tableActions.className = 'table-actions';
        [
            ['table-rename-btn', '✎', 'Rename table', 'rename'],
            ['table-description-btn', '¶', 'Edit table description', 'description'],
            ['table-group-btn', '▣', 'Move table to a group', 'group'],
            ['table-delete-btn', '×', 'Delete table', 'delete'],
        ].forEach(([className, text, title, action]) => {
            const btn = document.createElement('button');
            btn.className = `field-action-btn ${className}`;
            btn.type = 'button';
            btn.textContent = text;
            btn.title = title;
            btn.setAttribute('aria-label', `${title}: ${tableName}`);
            btn.onclick = e => {
                e.stopPropagation();
                table.dispatchEvent(
                    new CustomEvent('er:table-edit', {
                        bubbles: true,
                        detail: { action, tableName },
                    })
                );
            };
            tableActions.appendChild(btn);
        });
        header.appendChild(tableActions);

        table.appendChild(header);

        // Create body
        const body = document.createElement('div');
        body.className = 'table-body';

        if (visibleColumns.length > 0) {
            visibleColumns.forEach(column => {
                const field = this.createFieldElement(
                    column,
                    tableName,
                    compositeFkColumns.get(column.name),
                    indexedColumns.get(column.name)
                );
                body.appendChild(field);
            });
        }

        table.appendChild(body);
        this.applyDiffMarks(tableName, table);
        this.applyColumnMatches(tableName, table);

        // Add to canvas
        this.canvas.appendChild(table);

        this.applyBodyScrollLimit(body, viewSettings.maxVisibleColumns, visibleColumns.length);
        this.appendColumnVisibilityHint(table, {
            mode: viewSettings.columnMode,
            hiddenByModeCount,
            maxVisibleColumns: viewSettings.maxVisibleColumns,
            visibleCount: visibleColumns.length,
        });

        // Store reference
        this.tables.set(tableName, {
            element: table,
            data: tableData,
            position,
            dimensions: layoutEngine.getTableDimensions(tableName, tableData),
        });

        return table;
    }

    /**
     * Expand a world-space rect by the configured virtualization margin.
     * @param {Object} rect - Rectangle {x, y, width, height}
     * @returns {Object} Expanded rectangle
     */
    _expandRect(rect) {
        const margin = CONFIG.PERFORMANCE.VIRTUAL_RENDERING_MARGIN;
        return {
            x: rect.x - margin,
            y: rect.y - margin,
            width: rect.width + margin * 2,
            height: rect.height + margin * 2,
        };
    }

    /**
     * Measure every mounted table's real rendered size and feed corrected
     * dimensions back into the layout engine's estimate cache. Layout
     * placement runs before tables exist in the DOM, so long wrapped
     * descriptions can make the real box taller than the estimate used to
     * place it — this closes that gap once the DOM is available to measure.
     * @param {Object} tablesData - Table data object
     * @returns {boolean} True if any table's cached dimensions changed
     */
    measureAndCacheTableDimensions(tablesData) {
        let changed = false;
        this.tables.forEach((entry, tableName) => {
            // Members of a collapsed group share the pill element; its size is not theirs
            if (!entry.element || entry.collapsedGroup) return;
            const measured = {
                width: entry.element.offsetWidth,
                height: entry.element.offsetHeight,
            };
            const estimated = layoutEngine.getTableDimensions(tableName, tablesData[tableName]);
            if (
                Math.abs(measured.height - estimated.height) > 1 ||
                Math.abs(measured.width - estimated.width) > 1
            ) {
                layoutEngine.cacheTableDimensions(tableName, measured);
                entry.dimensions = measured;
                changed = true;
            }
        });
        return changed;
    }

    /**
     * Move mounted tables to corrected positions (e.g. after a collision
     * re-resolve) without a full re-render.
     * @param {Object} positions - Map of table name to {x, y}
     */
    applyTablePositions(positions) {
        Object.keys(positions).forEach(tableName => {
            const entry = this.tables.get(tableName);
            // The shared pill must not be dragged to each member's position in turn
            if (!entry || entry.collapsedGroup) return;
            entry.position = positions[tableName];
            if (entry.element) {
                entry.element.style.left = `${positions[tableName].x}px`;
                entry.element.style.top = `${positions[tableName].y}px`;
            }
        });
    }

    /**
     * Get a table's current rect regardless of mount state.
     * @param {string} tableName - Table name
     * @returns {Object|null} Rectangle {x, y, width, height}, or null if unknown
     */
    getTableRect(tableName) {
        const entry = this.tables.get(tableName);
        if (!entry) return null;
        if (entry.element) {
            return {
                x: entry.element.offsetLeft,
                y: entry.element.offsetTop,
                width: entry.element.offsetWidth || entry.dimensions.width,
                height: entry.element.offsetHeight || entry.dimensions.height,
            };
        }
        return {
            x: entry.position.x,
            y: entry.position.y,
            width: entry.dimensions.width,
            height: entry.dimensions.height,
        };
    }

    /**
     * Mount/unmount tables as the viewport moves, keeping a bounded set of live DOM nodes.
     * @param {Object} viewportRect - Visible world-space rect {x, y, width, height}
     * @returns {boolean} True if any table was mounted or unmounted
     */
    updateVirtualViewport(viewportRect) {
        if (!this.virtualizationActive || !viewportRect) return false;

        this._lastViewportRect = viewportRect;
        const expanded = this._expandRect(viewportRect);
        const changedTables = new Set();

        this.tables.forEach((entry, tableName) => {
            if (this._collapsedTableToGroup[tableName]) return;

            // Use the live rect when mounted — entry.position is only refreshed on unmount,
            // so a table dragged to a new spot would otherwise be tested against its stale pre-drag position.
            const tableRect = this.getTableRect(tableName);
            const shouldBeMounted = rectanglesOverlap(tableRect, expanded);
            const isMounted = !!entry.element;

            if (shouldBeMounted && !isMounted) {
                this.renderTable(tableName, entry.data, entry.position);
                changedTables.add(tableName);
            } else if (!shouldBeMounted && isMounted) {
                entry.position = { x: entry.element.offsetLeft, y: entry.element.offsetTop };
                entry.element.remove();
                entry.element = null;
                changedTables.add(tableName);
            }
        });

        if (changedTables.size > 0) {
            // Only edges incident to a table whose mounted state changed need re-routing
            this.renderRelationships(
                this.renderSettings.lineStyle,
                this.renderSettings.showCardinality,
                { onlyTable: changedTables }
            );
        }

        return changedTables.size > 0;
    }

    /**
     * Compute a world-space rect covering every table's position/dimensions,
     * regardless of whether it's currently mounted. Used to temporarily
     * defeat virtualization (e.g. for full-diagram export).
     * @returns {Object|null} Rectangle {x, y, width, height}, or null if no tables
     */
    getFullContentRect() {
        let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;

        this.tables.forEach((entry, tableName) => {
            const rect = this.getTableRect(tableName);
            if (!rect) return;
            minX = Math.min(minX, rect.x);
            minY = Math.min(minY, rect.y);
            maxX = Math.max(maxX, rect.x + rect.width);
            maxY = Math.max(maxY, rect.y + rect.height);
        });

        if (minX === Infinity) return null;

        const pad = 50;
        return {
            x: minX - pad,
            y: minY - pad,
            width: maxX - minX + pad * 2,
            height: maxY - minY + pad * 2,
        };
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

        if (
            !Number.isFinite(maxVisibleColumns) ||
            maxVisibleColumns <= 0 ||
            visibleCount <= maxVisibleColumns
        ) {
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
        const { mode, hiddenByModeCount } = hintInfo;
        const hintParts = [];

        if (mode === 'key-ref-only' && hiddenByModeCount > 0) {
            hintParts.push(`${hiddenByModeCount} non-key columns hidden`);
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
     * @param {string} [compositeFkTarget] - "table.column" this column references through a
     *     table-level (composite) FK, if any
     * @param {string[]} [indexes] - Descriptions of the table indexes the column is in, if any
     * @returns {HTMLElement} Field element
     */
    createFieldElement(column, tableName, compositeFkTarget, indexes) {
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

        if (column.foreign_key || compositeFkTarget) {
            const fkIcon = document.createElement('span');
            fkIcon.className = 'fk-icon';
            fkIcon.title = column.foreign_key
                ? `Foreign Key -> ${column.foreign_key.table}.${column.foreign_key.column}`
                : `Foreign Key (composite) -> ${compositeFkTarget}`;
            nameSpan.appendChild(fkIcon);
        }

        // Primary keys are implicitly NOT NULL, so only other columns get the badge
        if (column.not_null && !column.primary_key) {
            const nnBadge = document.createElement('span');
            nnBadge.className = 'nn-badge';
            nnBadge.title = 'NOT NULL';
            nameSpan.appendChild(nnBadge);
        }

        if (indexes) {
            const ixBadge = document.createElement('span');
            ixBadge.className = 'ix-badge';
            ixBadge.title = indexes.join('\n');
            nameSpan.appendChild(ixBadge);
        }

        field.appendChild(nameSpan);

        // Field type, followed by the default value when there is one
        const hasDefault = column.default !== undefined && column.default !== null;
        if (column.type || hasDefault) {
            const typeRow = hasDefault ? document.createElement('div') : field;
            if (hasDefault) typeRow.className = 'field-type-row';
            if (column.type) {
                const typeSpan = document.createElement('span');
                typeSpan.className = 'field-type';
                typeSpan.textContent = column.type;
                const values = enumValues(this.enums, column.type);
                if (values) {
                    typeSpan.classList.add('field-type-enum');
                    typeSpan.title = `Enum ${column.type}: ${values.join(', ')}`;
                }
                typeRow.appendChild(typeSpan);
            }
            if (hasDefault) {
                const defaultSpan = document.createElement('span');
                defaultSpan.className = 'field-default';
                defaultSpan.textContent = `= ${column.default}`;
                defaultSpan.title = `Default: ${column.default}`;
                typeRow.appendChild(defaultSpan);
                field.appendChild(typeRow);
            }
        }

        // Field description
        if (column.description) {
            const descSpan = document.createElement('div');
            descSpan.className = 'field-description';
            descSpan.textContent = column.description;
            field.appendChild(descSpan);
        }

        // Edit controls, shown on hover/focus; the app writes the edits to the YAML
        const actions = document.createElement('span');
        actions.className = 'field-actions';
        [
            ['field-fk-handle', '⇢', 'Drag onto another column to make this a foreign key to it'],
            ['field-rename-btn', '✎', 'Rename column'],
            ['field-delete-btn', '×', 'Delete column'],
        ].forEach(([className, text, title]) => {
            const btn = document.createElement('button');
            btn.className = `field-action-btn ${className}`;
            btn.type = 'button';
            btn.textContent = text;
            btn.title = title;
            btn.setAttribute('aria-label', `${title}: ${tableName}.${column.name}`);
            if (className !== 'field-fk-handle') {
                const action = className === 'field-rename-btn' ? 'rename' : 'delete';
                btn.onclick = e => {
                    e.stopPropagation();
                    field.dispatchEvent(
                        new CustomEvent('er:column-edit', {
                            bubbles: true,
                            detail: { action, tableName, columnName: column.name },
                        })
                    );
                };
            }
            actions.appendChild(btn);
        });
        field.appendChild(actions);

        return field;
    }

    /**
     * Render all relationships
     * @param {string} lineStyle - Line style (curved, orthogonal, straight)
     * @param {boolean} showCardinality - Show cardinality labels
     * @param {Object} options - { onlyTable } - a table name (or Set of names); when set, only the connections
     *   touching those tables are removed/recreated; every other connection's DOM
     *   is left untouched. Used during table drag so each mousemove only pays
     *   for the edges that actually moved, instead of a full re-render.
     */
    renderRelationships(lineStyle = 'curved', showCardinality = true, { onlyTable } = {}) {
        // Build obstacle caches once for all connections this render pass
        this._buildRoutingCache();

        const onlyTables = onlyTable
            ? onlyTable instanceof Set
                ? onlyTable
                : new Set([onlyTable])
            : null;
        const touchesOnly = (from, to) => onlyTables.has(from) || onlyTables.has(to);

        const relationshipsToRender = onlyTables
            ? this.relationships.filter(rel => touchesOnly(rel.from, rel.to))
            : this.relationships;

        if (onlyTables) {
            // Bridges depend on every currently-rendered path, so always clear
            // them; only the affected paths/labels are removed and rebuilt.
            // Scoped to .bridge-line, not every <line> — svgLayer also holds
            // the cardinality marker defs' <line> glyphs, which a bare 'line'
            // selector would strip on every drag frame.
            this.svgLayer.querySelectorAll('line.bridge-line').forEach(el => el.remove());
            this.svgLayer
                .querySelectorAll('path.connection-line, text.cardinality-text')
                .forEach(el => {
                    if (touchesOnly(el.getAttribute('data-from'), el.getAttribute('data-to'))) {
                        el.remove();
                    }
                });
        } else {
            // Clear existing connections and bridge overlays
            this.svgLayer.querySelectorAll('path, text, line').forEach(el => el.remove());
        }

        relationshipsToRender.forEach(rel => {
            const fromTable = this.tables.get(rel.from);
            const toTable = this.tables.get(rel.to);

            // Skip only when both endpoints are off-screen (virtualized); a single unmounted
            // end is anchored from its stored position and dimensions instead
            if (!fromTable || !toTable) return;
            if (!fromTable.element && !toTable.element) return;

            // Skip edges between tables in the same collapsed group
            const fromGroup = this._collapsedTableToGroup[rel.from];
            const toGroup = this._collapsedTableToGroup[rel.to];
            if (fromGroup && fromGroup === toGroup) return;

            try {
                const path = this.createConnectionPath(
                    fromTable.element,
                    toTable.element,
                    rel,
                    lineStyle,
                    fromTable.element ? null : this.getTableRect(rel.from),
                    toTable.element ? null : this.getTableRect(rel.to)
                );

                this.svgLayer.appendChild(path);

                if (showCardinality) {
                    this.addCardinalityLabels(path, rel);
                }
            } catch (error) {
                console.warn(`Failed to render relationship ${rel.from} -> ${rel.to}:`, error);
            }
        });

        // Render bridge overlays at crossing points
        this.renderBridges();

        // Freshly built paths, labels and bridges start undimmed; re-apply the active filters
        if (this._highlightedTable) this.highlightTable(this._highlightedTable);
        if (this._neighbourSet)
            this.setNeighbourFilter(this._neighbourSet, this._neighbourEdgeKeys);
    }

    /**
     * Find a field element by column name. Compares attribute values directly
     * rather than building a selector, so names containing quotes/backslashes are safe.
     * @param {HTMLElement} tableEl - Table element
     * @param {string} name - Column name
     * @returns {HTMLElement|null} Field element
     */
    findFieldElement(tableEl, name) {
        for (const field of tableEl.querySelectorAll('.field')) {
            if (field.getAttribute('data-field') === name) return field;
        }
        return null;
    }

    /**
     * Create connection path between tables at column level
     * @param {HTMLElement} fromEl - Source table element
     * @param {HTMLElement} toEl - Target table element
     * @param {Object} relationship - Relationship data
     * @param {string} lineStyle - Line style
     * @param {Object|null} [fromRectOverride] - Rect to use when fromEl is unmounted (null)
     * @param {Object|null} [toRectOverride] - Rect to use when toEl is unmounted (null)
     * @returns {SVGElement} Path element
     */
    createConnectionPath(
        fromEl,
        toEl,
        relationship,
        lineStyle,
        fromRectOverride = null,
        toRectOverride = null
    ) {
        // Find the specific field elements (an unmounted end anchors at table centre-height)
        const fromField = fromEl ? this.findFieldElement(fromEl, relationship.fromField) : null;
        const toField = toEl ? this.findFieldElement(toEl, relationship.toField) : null;

        const fromRect = fromEl ? this.getElementCanvasRect(fromEl) : fromRectOverride;
        const toRect = toEl ? this.getElementCanvasRect(toEl) : toRectOverride;

        // Calculate connection points at field level
        const points =
            fromEl === toEl
                ? this.calculateSelfLoopPoints(fromRect, fromField, toField)
                : this.calculateFieldConnectionPoints(fromRect, toRect, fromField, toField);

        // Egress leaves outward from the edge each end actually docks on
        const fromOuter = {
            x: points.from.x + (points.fromSide === 'right' ? 1 : -1) * this.connectorEgressGap,
            y: points.from.y,
        };
        const toOuter = {
            x: points.to.x + (points.toSide === 'right' ? 1 : -1) * this.connectorEgressGap,
            y: points.to.y,
        };

        // Create path based on style
        let pathData;
        if (fromEl === toEl) {
            // Self-referencing FK: loop out of the right edge and back in
            const bulge = points.from.x + this.selfLoopOffset;
            pathData =
                `M ${points.from.x} ${points.from.y} ` +
                `C ${bulge} ${points.from.y} ${bulge} ${points.to.y} ${points.to.x} ${points.to.y}`;
        } else
            switch (lineStyle) {
                case 'straight':
                    pathData = this.createPolylinePath([
                        points.from,
                        fromOuter,
                        toOuter,
                        points.to,
                    ]);
                    break;
                case 'orthogonal':
                case 'orthogonal-sharp':
                    pathData = this.createOrthogonalPath(
                        fromOuter,
                        toOuter,
                        lineStyle === 'orthogonal',
                        fromEl,
                        toEl,
                        [points.from, points.to]
                    );
                    break;
                case 'curved':
                default:
                    pathData = this.createCurvedPath(
                        points.from,
                        points.to,
                        fromOuter,
                        toOuter,
                        fromEl,
                        toEl
                    );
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
            style: 'pointer-events: stroke; cursor: pointer;',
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
     * @returns {Object} Connection points {from, to, fromSide, toSide}
     */
    /**
     * Return an element rectangle in canvas-local coordinates.
     * @param {HTMLElement} element - Element to measure
     * @returns {Object} Rectangle {x, y, width, height}
     */
    getElementCanvasRect(element) {
        return {
            x: element.offsetLeft,
            y: element.offsetTop,
            width: element.offsetWidth,
            height: element.offsetHeight,
        };
    }

    /**
     * Return field row center Y in canvas-local coordinates.
     * @param {HTMLElement|null} field - Field element
     * @param {Object} tableRect - Table rect in canvas coordinates
     * @returns {number} Center Y coordinate
     */
    getFieldCenterY(field, tableRect) {
        if (!field) {
            return tableRect.y + tableRect.height / 2;
        }

        return tableRect.y + field.offsetTop + field.offsetHeight / 2;
    }

    /**
     * Connection points for a self-referencing FK: both ends on the table's
     * right edge, at the FK row and the referenced row.
     * @param {Object} tableRect - Table rect
     * @param {HTMLElement|null} fromField - FK field element
     * @param {HTMLElement|null} toField - Referenced field element
     * @returns {Object} Connection points {from, to, fromSide, toSide}
     */
    calculateSelfLoopPoints(tableRect, fromField, toField) {
        const x = tableRect.x + tableRect.width;
        const fromY = this.getFieldCenterY(fromField, tableRect);
        let toY = this.getFieldCenterY(toField, tableRect);
        // Keep the loop visible when both ends land on the same row
        if (Math.abs(toY - fromY) < 16) toY = fromY + 16;
        return { from: { x, y: fromY }, to: { x, y: toY }, fromSide: 'right', toSide: 'right' };
    }

    /**
     * Calculate connection points anchored to specific field rows
     * @param {Object} fromTableRect - Source table rect
     * @param {Object} toTableRect - Target table rect
     * @param {HTMLElement|null} fromField - Source field element
     * @param {HTMLElement|null} toField - Target field element
     * @returns {Object} Connection points {from, to, fromSide, toSide}
     */
    calculateFieldConnectionPoints(fromTableRect, toTableRect, fromField, toField) {
        const fromFieldY = this.getFieldCenterY(fromField, fromTableRect);
        const toFieldY = this.getFieldCenterY(toField, toTableRect);

        const fromLeft = fromTableRect.x;
        const fromRight = fromTableRect.x + fromTableRect.width;
        const toLeft = toTableRect.x;
        const toRight = toTableRect.x + toTableRect.width;

        const fromCenterX = fromLeft + fromTableRect.width / 2;
        const toCenterX = toLeft + toTableRect.width / 2;

        if (fromCenterX < toCenterX) {
            return {
                from: { x: fromRight, y: fromFieldY },
                to: { x: toLeft, y: toFieldY },
                fromSide: 'right',
                toSide: 'left',
            };
        }

        return {
            from: { x: fromLeft, y: fromFieldY },
            to: { x: toRight, y: toFieldY },
            fromSide: 'left',
            toSide: 'right',
        };
    }

    /**
     * Create curved path. When source/target elements are known, first tries
     * the same obstacle-aware A* route used for orthogonal styles — if that
     * route needs bends to get around tables in between, a smooth spline is
     * drawn through its waypoints instead of a straight endpoint-to-endpoint
     * curve so the line doesn't cut through those tables. If the direct path
     * is already clear, falls back to the plain S-curve.
     * @param {Object} from - Start point
     * @param {Object} to - End point
     * @param {Object} fromOuter - Egress point past the source table edge
     * @param {Object} toOuter - Egress point before the target table edge
     * @param {HTMLElement} [fromEl] - Source table element
     * @param {HTMLElement} [toEl] - Target table element
     * @returns {string} SVG path data
     */
    createCurvedPath(from, to, fromOuter = from, toOuter = to, fromEl = null, toEl = null) {
        const start = fromOuter || from;
        const end = toOuter || to;

        if (fromEl && toEl) {
            const obstacles = this.getRoutingObstacles(fromEl, toEl);
            const softObstacles = this.getRoutingSoftObstacles(fromEl, toEl);
            const waypoints = this.findObstacleAwareOrthogonalRoute(
                start,
                end,
                obstacles,
                softObstacles
            );
            if (waypoints.length > 2) {
                const smoothPoints = this.normalizeOrthogonalPoints([from, ...waypoints, to]);
                return this.createSmoothPathThroughPoints(smoothPoints);
            }
        }

        const dx = to.x - from.x;
        const absDx = Math.abs(dx);
        const direction = dx >= 0 ? 1 : -1;
        const curve = Math.max(30, Math.min(180, absDx * 0.45));

        // Control points follow each end's egress direction; fall back to dx when there is no egress gap
        const fromDir = Math.sign(start.x - from.x) || direction;
        const toDir = Math.sign(end.x - to.x) || -direction;
        const c1x = start.x + fromDir * curve;
        const c2x = end.x + toDir * curve;

        return `M ${from.x} ${from.y} L ${start.x} ${start.y} C ${c1x} ${start.y}, ${c2x} ${end.y}, ${end.x} ${end.y} L ${to.x} ${to.y}`;
    }

    /**
     * Build a smooth Catmull-Rom-derived cubic-bezier spline that passes
     * through every given point, in order.
     * @param {Array} points - Waypoints the curve must pass through
     * @returns {string} SVG path data
     */
    createSmoothPathThroughPoints(points) {
        if (!points || points.length < 2) {
            return '';
        }
        if (points.length === 2) {
            return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
        }

        let d = `M ${points[0].x} ${points[0].y}`;
        for (let i = 0; i < points.length - 1; i++) {
            const p0 = points[i - 1] || points[i];
            const p1 = points[i];
            const p2 = points[i + 1];
            const p3 = points[i + 2] || p2;

            // Clamp each control-point offset to a third of its own segment's
            // length. Uniform Catmull-Rom tangents overshoot badly when
            // adjacent segments differ a lot in length (e.g. a 20px egress
            // stub followed by a 400px run), producing dips/hooks that swing
            // far off the actual route.
            const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
            const maxOffset = segLen / 3;
            const clampOffset = (vx, vy) => {
                const len = Math.hypot(vx, vy);
                const scale = len > maxOffset && len > 0 ? maxOffset / len : 1;
                return { x: vx * scale, y: vy * scale };
            };
            const v1 = clampOffset((p2.x - p0.x) / 6, (p2.y - p0.y) / 6);
            const v2 = clampOffset((p3.x - p1.x) / 6, (p3.y - p1.y) / 6);

            const c1x = p1.x + v1.x;
            const c1y = p1.y + v1.y;
            const c2x = p2.x - v2.x;
            const c2y = p2.y - v2.y;

            d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
        }
        return d;
    }

    /**
     * Create orthogonal path
     * @param {Object} from - Start point
     * @param {Object} to - End point
     * @param {boolean} rounded - Use rounded corners
     * @returns {string} SVG path data
     */
    createOrthogonalPath(
        from,
        to,
        rounded = true,
        fromEl = null,
        toEl = null,
        endpointAnchors = null
    ) {
        const obstacles = this.getRoutingObstacles(fromEl, toEl);
        const softObstacles = this.getRoutingSoftObstacles(fromEl, toEl);
        const points = this.findObstacleAwareOrthogonalRoute(from, to, obstacles, softObstacles);
        const withAnchors =
            endpointAnchors && endpointAnchors.length === 2
                ? [endpointAnchors[0], ...points, endpointAnchors[1]]
                : points;
        const normalizedPoints = this.normalizeOrthogonalPoints(withAnchors);

        if (rounded) {
            return this.createRoundedOrthogonalPath(normalizedPoints, 9);
        }

        return this.createPolylinePath(normalizedPoints);
    }

    /**
     * Pre-compute obstacle and soft-obstacle arrays once per render pass.
     * Subsequent per-connection calls filter from the cached arrays.
     */
    _buildRoutingCache() {
        const inflate = 8;
        this._routingObstacles = [];
        this.tables.forEach(tableInfo => {
            const el = tableInfo.element;
            if (!el) return;
            this._routingObstacles.push({
                el,
                x1: el.offsetLeft - inflate,
                y1: el.offsetTop - inflate,
                x2: el.offsetLeft + el.offsetWidth + inflate,
                y2: el.offsetTop + el.offsetHeight + inflate,
            });
        });

        const groupPadding = 12;
        this._routingSoftObstacles = [];
        this.tableGroups.forEach(groupInfo => {
            const el = groupInfo.element;
            if (!el) return;
            const groupTables = Array.isArray(groupInfo.data?.tables) ? groupInfo.data.tables : [];
            this._routingSoftObstacles.push({
                el,
                groupTables,
                x1: el.offsetLeft - groupPadding,
                y1: el.offsetTop - groupPadding,
                x2: el.offsetLeft + el.offsetWidth + groupPadding,
                y2: el.offsetTop + el.offsetHeight + groupPadding,
                boundaryBand: 26,
                borderWeightBase: 520,
                interiorWeightBase: 220,
            });
        });

        // Built once per render and reused by every edge below — this is what
        // replaces the old per-edge O(obstacles^2) visibility graph. Includes
        // every table (not per-edge-filtered) since the connectorEgressGap
        // (20px) already clears each edge's own departure/arrival table past
        // the obstacle inflate margin (8px), so a table never blocks its own
        // dock point on the shared grid.
        this._routingGrid = this._buildRoutingGrid(this._routingObstacles);
        this._usedGridEdges = new Set();
    }

    /**
     * Return strict routing obstacles excluding source/target tables.
     * Filters from the shared cache built by _buildRoutingCache().
     * @param {HTMLElement|null} fromEl - Source table element
     * @param {HTMLElement|null} toEl - Target table element
     * @returns {Array} Obstacle rectangles
     */
    getRoutingObstacles(fromEl, toEl) {
        return (this._routingObstacles || [])
            .filter(o => o.el !== fromEl && o.el !== toEl)
            .map(({ x1, y1, x2, y2 }) => ({ x1, y1, x2, y2 }));
    }

    /**
     * Return soft routing obstacles (group boxes) with endpoint-adjusted weights.
     * Filters from the shared cache built by _buildRoutingCache().
     * @param {HTMLElement|null} fromEl - Source table element
     * @param {HTMLElement|null} toEl - Target table element
     * @returns {Array} Soft obstacle rectangles
     */
    getRoutingSoftObstacles(fromEl, toEl) {
        const fromName = fromEl?.getAttribute('data-table-name') ?? null;
        const toName = toEl?.getAttribute('data-table-name') ?? null;
        return (this._routingSoftObstacles || []).map(o => {
            const containsEndpoint =
                o.groupTables.includes(fromName) || o.groupTables.includes(toName);
            return {
                x1: o.x1,
                y1: o.y1,
                x2: o.x2,
                y2: o.y2,
                boundaryBand: o.boundaryBand,
                borderWeight: containsEndpoint ? o.borderWeightBase * 0.58 : o.borderWeightBase,
                interiorWeight: containsEndpoint
                    ? o.interiorWeightBase * 0.5
                    : o.interiorWeightBase,
            };
        });
    }

    /**
     * Find an orthogonal route that avoids obstacles via a shared coarse
     * routing grid (A*), falling back to a direct L-shaped route when cheaper.
     * @param {Object} from - Start point
     * @param {Object} to - End point
     * @param {Array} obstacles - Obstacle rectangles
     * @returns {Array} Route points
     */
    findObstacleAwareOrthogonalRoute(from, to, obstacles, softObstacles = []) {
        const directCandidates = [
            [from, { x: to.x, y: from.y }, to],
            [from, { x: from.x, y: to.y }, to],
        ];

        let bestDirect = null;
        let bestDirectCost = Infinity;

        for (const candidate of directCandidates) {
            if (this.isPathClear(candidate, obstacles)) {
                const normalized = this.normalizeOrthogonalPoints(candidate);
                const cost = this.calculatePathCost(normalized, softObstacles);

                if (cost < bestDirectCost) {
                    bestDirect = normalized;
                    bestDirectCost = cost;
                }
            }
        }

        // Reuse the shared per-render grid when available; otherwise (e.g. a
        // standalone call with no prior _buildRoutingCache()) build a one-off
        // grid scoped to this call's own obstacles.
        const grid = this._routingGrid || this._buildRoutingGrid(obstacles);
        // The connector bend (inside _routeOnGrid) must be checked against
        // the SAME obstacle set the grid itself was rasterized from. The
        // shared grid is built from the full unfiltered table list
        // (_buildRoutingCache passes this._routingObstacles, not this call's
        // own per-edge-filtered `obstacles`, which excludes this edge's own
        // source/destination table) — using the filtered list here would let
        // a bend clip straight through the edge's own table while looking
        // "clear" to a check that excluded it.
        const bendObstacles = this._routingGrid ? this._routingObstacles : obstacles;
        const gridRoute = this._routeOnGrid(grid, from, to, bendObstacles, softObstacles);

        if (gridRoute) {
            const normalizedRoute = this._straightenOrthogonalRoute(
                this.normalizeOrthogonalPoints(gridRoute),
                bendObstacles,
                softObstacles
            );
            const gridCost = this.calculatePathCost(normalizedRoute, softObstacles);

            if (bestDirect && bestDirectCost <= gridCost) {
                return bestDirect;
            }

            return normalizedRoute;
        }

        if (bestDirect) {
            return bestDirect;
        }

        // Safe fallback when no valid obstacle-aware path exists.
        const fallback = [from, { x: to.x, y: from.y }, to];
        return this.normalizeOrthogonalPoints(fallback);
    }

    /**
     * Build a shared coarse lattice graph covering every hard obstacle, once
     * per render pass. Reused by every edge — this is what replaces the old
     * per-edge O(obstacles^2) waypoint/visibility-graph construction.
     * @param {Array} obstacles - Hard obstacle rectangles
     * @returns {Object} Grid {cellSize, minX, minY, cols, rows, nodes, edges}
     */
    _buildRoutingGrid(obstacles) {
        if (!obstacles.length) {
            return {
                cellSize: ROUTING_GRID_CELL,
                minX: 0,
                minY: 0,
                cols: 0,
                rows: 0,
                nodes: () => undefined,
                edges: () => [],
            };
        }

        let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;
        obstacles.forEach(o => {
            minX = Math.min(minX, o.x1);
            minY = Math.min(minY, o.y1);
            maxX = Math.max(maxX, o.x2);
            maxY = Math.max(maxY, o.y2);
        });

        // Scale resolution to the diagram's own size: a fixed fine cell size
        // works (and is needed) for typical diagrams, but a very large one
        // (e.g. a wide synthetic stress-test schema) would otherwise force
        // every long edge through thousands of fine-grained steps. Coarsening
        // keeps total A* work roughly bounded regardless of diagram scale —
        // a connector spanning thousands of px doesn't need 14px precision
        // to look clean.
        const span = Math.max(maxX - minX, maxY - minY);
        const cellSize = Math.max(ROUTING_GRID_CELL, span / ROUTING_GRID_TARGET_SPAN_CELLS);

        const margin = cellSize * 4;
        minX -= margin;
        minY -= margin;
        maxX += margin;
        maxY += margin;

        const cols = Math.max(1, Math.ceil((maxX - minX) / cellSize));
        const rows = Math.max(1, Math.ceil((maxY - minY) / cellSize));
        const epsilon = 0.1;

        // Rasterize each obstacle onto only the cells its own bounding box
        // overlaps — O(total obstacle area / cellSize^2), not O(grid area).
        const halfCell = cellSize / 2;
        const blocked = new Set();
        obstacles.forEach(o => {
            // Search bounds are expanded by halfCell too — a cell just
            // outside the obstacle's raw bbox can still have its square
            // overlap the obstacle, and must be reachable by this loop to be
            // correctly marked blocked below.
            const gxMin = Math.max(0, Math.floor((o.x1 - halfCell - minX) / cellSize));
            const gxMax = Math.min(cols - 1, Math.ceil((o.x2 + halfCell - minX) / cellSize));
            const gyMin = Math.max(0, Math.floor((o.y1 - halfCell - minY) / cellSize));
            const gyMax = Math.min(rows - 1, Math.ceil((o.y2 + halfCell - minY) / cellSize));

            for (let gy = gyMin; gy <= gyMax; gy++) {
                for (let gx = gxMin; gx <= gxMax; gx++) {
                    const cx = minX + gx * cellSize;
                    const cy = minY + gy * cellSize;
                    // Block if the cell's own square overlaps the obstacle's
                    // interior, not just its center point — correct even when
                    // an obstacle is narrower than one cell (which a bare
                    // center-sample would silently route straight through),
                    // and stays correct as cellSize scales up adaptively for
                    // large diagrams (see ROUTING_GRID_TARGET_SPAN_CELLS).
                    // Border-permissive, matching isSegmentClear's interior test.
                    if (
                        cx + halfCell > o.x1 + epsilon &&
                        cx - halfCell < o.x2 - epsilon &&
                        cy + halfCell > o.y1 + epsilon &&
                        cy - halfCell < o.y2 - epsilon
                    ) {
                        blocked.add(gy * cols + gx);
                    }
                }
            }
        });

        // Diagrams can be very elongated (e.g. a wide single-row hierarchical
        // layout), making cols*rows far larger than the cell count any single
        // route actually needs. Rather than eagerly materializing a {nodes,
        // edges} entry for every open cell (which alone cost ~450ms on a
        // 150-table synthetic schema — most of it on cells no edge ever
        // visits), nodes/edges are functions that compute a cell's point/
        // neighbors on demand from its "gx,gy" id (shortestPath supports both
        // function and plain-object graphs). Cost becomes proportional to the
        // cells A* actually touches, not the grid's bounding-box area.
        const isOpen = (gx, gy) =>
            gx >= 0 && gx < cols && gy >= 0 && gy < rows && !blocked.has(gy * cols + gx);
        const pointFor = (gx, gy) => ({ x: minX + gx * cellSize, y: minY + gy * cellSize });
        const NEIGHBOR_DIRS = [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
        ];

        const nodes = id => {
            const [gx, gy] = id.split(',').map(Number);
            return isOpen(gx, gy) ? pointFor(gx, gy) : undefined;
        };

        const edges = id => {
            const [gx, gy] = id.split(',').map(Number);
            if (!isOpen(gx, gy)) return [];
            const neighbors = [];
            for (const [dx, dy] of NEIGHBOR_DIRS) {
                if (isOpen(gx + dx, gy + dy)) {
                    neighbors.push({ to: `${gx + dx},${gy + dy}`, cost: cellSize });
                }
            }
            return neighbors;
        };

        return { cellSize, minX, minY, cols, rows, nodes, edges };
    }

    /**
     * Find candidate open lattice nodes near a point, nearest ring first.
     * Several candidates (not just the nearest) are returned because the
     * nearest one isn't always reachable from the point by a clear bend —
     * see _connectorBend/_pickGridDock. Kept cheap/local (a small fixed cell
     * radius): the rare case where even this isn't enough is handled by
     * _localConnectorRoute's bounded fallback instead of widening this scan.
     * @param {Object} grid - Grid from _buildRoutingGrid()
     * @param {Object} point - Point to snap
     * @returns {Array<string>} Lattice node ids, nearest-ring first
     */
    _snapToGridNodeCandidates(grid, point) {
        if (!grid.cols || !grid.rows) return [];
        const gx = Math.round((point.x - grid.minX) / grid.cellSize);
        const gy = Math.round((point.y - grid.minY) / grid.cellSize);
        const candidates = [];

        for (let radius = 0; radius <= 3 && candidates.length < 8; radius++) {
            for (let dy = -radius; dy <= radius; dy++) {
                for (let dx = -radius; dx <= radius; dx++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
                    const id = `${gx + dx},${gy + dy}`;
                    if (grid.nodes(id)) candidates.push(id);
                }
            }
        }
        return candidates;
    }

    /**
     * Connector bend between an exact point and a lattice node, picking
     * whichever axis-aligned L-shaped bend is unobstructed.
     * @param {Object} a - Exact point (from/to)
     * @param {Object} b - Lattice node point
     * @param {Array} obstacles - Obstacle rectangles
     * @returns {Array|null} Zero or one intermediate bend point, or null if
     *   neither candidate bend is clear
     */
    _connectorBend(a, b, obstacles) {
        if (a.x === b.x || a.y === b.y) return [];

        const bendA = { x: b.x, y: a.y };
        if (this.isSegmentClear(a, bendA, obstacles) && this.isSegmentClear(bendA, b, obstacles)) {
            return [bendA];
        }

        const bendB = { x: a.x, y: b.y };
        if (this.isSegmentClear(a, bendB, obstacles) && this.isSegmentClear(bendB, b, obstacles)) {
            return [bendB];
        }

        return null;
    }

    /**
     * Straighten a normalized orthogonal route by greedily replacing runs of
     * waypoints with a direct segment or a single clear L-bend ("string
     * pulling"). The lattice A* frequently returns stair-step paths when many
     * equal-cost routes exist; without this pass the spline/rounded renderers
     * wiggle through every 1-cell stair corner. A shortcut is only taken when
     * it is clear of hard obstacles and its cost (length + soft-obstacle
     * penalty) does not exceed the sub-path it replaces, so routes that
     * deliberately skirt a group box keep doing so.
     * @param {Array} points - Normalized orthogonal route points
     * @param {Array} obstacles - Hard obstacle rectangles
     * @param {Array} softObstacles - Soft obstacles for cost comparison
     * @returns {Array} Straightened route points
     */
    _straightenOrthogonalRoute(points, obstacles, softObstacles = []) {
        if (!points || points.length <= 2) {
            return points;
        }

        // Stair-step detection threshold, scaled to the active grid.
        const cellSize = this._routingGrid ? this._routingGrid.cellSize : ROUTING_GRID_CELL;
        const maxStairSegment = cellSize * STAIRCASE_MAX_SEGMENT_CELLS;

        const result = [points[0]];
        let i = 0;
        while (i < points.length - 1) {
            let advanced = false;
            for (let k = points.length - 1; k > i + 1; k--) {
                const a = points[i];
                const b = points[k];
                // _connectorBend treats aligned points as trivially connected
                // without a clearance check, so check that case explicitly.
                const bend =
                    a.x === b.x || a.y === b.y
                        ? this.isSegmentClear(a, b, obstacles)
                            ? []
                            : null
                        : this._connectorBend(a, b, obstacles);
                if (bend === null) continue;

                const shortcut = [a, ...bend, b];
                const replaced = points.slice(i, k + 1);

                // A replaced run made entirely of grid-cell-scale segments is
                // a stair-step artifact: flatten it whenever it is hard-clear,
                // even at a small soft-penalty cost. Longer deliberate detours
                // (e.g. skirting a group box) must still win on cost.
                const isStaircase = replaced.every(
                    (p, idx) =>
                        idx === 0 ||
                        Math.abs(p.x - replaced[idx - 1].x) + Math.abs(p.y - replaced[idx - 1].y) <=
                            maxStairSegment
                );

                if (
                    isStaircase ||
                    this.calculatePathCost(shortcut, softObstacles) <=
                        this.calculatePathCost(replaced, softObstacles)
                ) {
                    shortcut.slice(1).forEach(p => result.push(p));
                    i = k;
                    advanced = true;
                    break;
                }
            }
            if (!advanced) {
                result.push(points[i + 1]);
                i += 1;
            }
        }

        return this.normalizeOrthogonalPoints(result);
    }

    /**
     * Pick the nearest grid-node candidate that a point can actually reach
     * with a clear connector bend, instead of always committing to the
     * single nearest cell (which is often blocked-adjacent in dense layouts
     * and would otherwise force a bend straight through an obstacle).
     * @param {Object} grid - Grid from _buildRoutingGrid()
     * @param {Object} point - Exact point (from/to)
     * @param {Array} obstacles - Obstacle rectangles
     * @returns {Object|null} {id, bend} or null if no candidate works
     */
    _pickGridDock(grid, point, obstacles) {
        const candidates = this._snapToGridNodeCandidates(grid, point);

        for (const id of candidates) {
            const bend = this._connectorBend(point, grid.nodes(id), obstacles);
            if (bend !== null) {
                return { id, bend };
            }
        }

        // Rare case: a tightly-packed cluster of obstacles surrounds the dock
        // point and none of the nearby candidates offer a clear straight
        // L-shaped bend. Fall back to a small local visibility search instead
        // of giving up — see _localConnectorRoute.
        for (const id of candidates) {
            const bend = this._localConnectorRoute(point, grid.nodes(id), obstacles);
            if (bend !== null) {
                return { id, bend };
            }
        }

        return null;
    }

    /**
     * Last-resort connector bend for when no nearby grid candidate offers a
     * clear straight L-shaped bend: build a small waypoint/visibility graph
     * from just the obstacles near `point`/`gridNode` (bounded by
     * DOCK_SEARCH_REACH_PX, not the whole diagram) and search it directly —
     * the same technique the old per-edge algorithm used everywhere, scoped
     * down here to only the rare cases that actually need it.
     * @param {Object} point - Exact point (from/to)
     * @param {Object} gridNode - Target lattice node point
     * @param {Array} obstacles - Obstacle rectangles
     * @returns {Array|null} Intermediate bend points (point -> ... -> gridNode), or null
     */
    _localConnectorRoute(point, gridNode, obstacles) {
        const reach = DOCK_SEARCH_REACH_PX;
        const minX = Math.min(point.x, gridNode.x) - reach;
        const maxX = Math.max(point.x, gridNode.x) + reach;
        const minY = Math.min(point.y, gridNode.y) - reach;
        const maxY = Math.max(point.y, gridNode.y) + reach;
        const nearby = obstacles.filter(
            o => o.x2 > minX && o.x1 < maxX && o.y2 > minY && o.y1 < maxY
        );
        if (!nearby.length) return null;

        const points = [];
        const addPoint = (x, y, id = null) =>
            points.push({ x: Math.round(x), y: Math.round(y), id });
        addPoint(point.x, point.y, 'start');
        addPoint(gridNode.x, gridNode.y, 'end');
        nearby.forEach(o => {
            addPoint(o.x1, o.y1);
            addPoint(o.x1, o.y2);
            addPoint(o.x2, o.y1);
            addPoint(o.x2, o.y2);
            addPoint(point.x, o.y1);
            addPoint(point.x, o.y2);
            addPoint(gridNode.x, o.y1);
            addPoint(gridNode.x, o.y2);
            addPoint(o.x1, point.y);
            addPoint(o.x2, point.y);
            addPoint(o.x1, gridNode.y);
            addPoint(o.x2, gridNode.y);
        });

        const uniqueByKey = new Map();
        points.forEach((p, i) => {
            const key = `${p.x}:${p.y}`;
            if (!uniqueByKey.has(key)) {
                uniqueByKey.set(key, { ...p, id: p.id || `n${i}` });
            } else if (p.id) {
                uniqueByKey.get(key).id = p.id;
            }
        });
        const waypoints = Array.from(uniqueByKey.values());

        const nodes = {};
        const edges = {};
        waypoints.forEach(p => {
            nodes[p.id] = { x: p.x, y: p.y };
            edges[p.id] = [];
        });
        for (let i = 0; i < waypoints.length; i++) {
            for (let j = i + 1; j < waypoints.length; j++) {
                const a = waypoints[i];
                const b = waypoints[j];
                if (a.x !== b.x && a.y !== b.y) continue;
                if (!this.isSegmentClear(a, b, nearby)) continue;
                const cost = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
                edges[a.id].push({ to: b.id, cost });
                edges[b.id].push({ to: a.id, cost });
            }
        }

        const result = this.shortestPath({ nodes, edges }, 'start', 'end');
        if (!result) return null;
        return result.route.slice(1, -1).map(id => nodes[id]);
    }

    /**
     * Route a single edge through the shared coarse grid lattice with A*.
     * @param {Object} grid - Grid from _buildRoutingGrid()
     * @param {Object} from - Exact start point
     * @param {Object} to - Exact end point
     * @param {Array} obstacles - Obstacle rectangles (for connector bends)
     * @param {Array} softObstacles - Soft obstacles for per-edge penalties
     * @returns {Array|null} Route points (from -> ... -> to), or null
     */
    _routeOnGrid(grid, from, to, obstacles, softObstacles) {
        const startDock = this._pickGridDock(grid, from, obstacles);
        const endDock = this._pickGridDock(grid, to, obstacles);
        if (!startDock || !endDock) return null;

        const usedGridEdges = this._usedGridEdges;
        const extraCost = (curId, nextId, curPt, nextPt) => {
            const penalty = this.calculateSoftObstaclePenalty(curPt, nextPt, softObstacles);
            const laneKey = curId < nextId ? `${curId}|${nextId}` : `${nextId}|${curId}`;
            return penalty + (usedGridEdges.has(laneKey) ? LANE_PENALTY : 0);
        };

        const result = this.shortestPath(grid, startDock.id, endDock.id, extraCost);
        if (!result) return null;

        // Mark this route's lattice edges as used so later parallel
        // connections this render pass get nudged onto an adjacent lane.
        for (let i = 0; i < result.route.length - 1; i++) {
            const a = result.route[i];
            const b = result.route[i + 1];
            usedGridEdges.add(a < b ? `${a}|${b}` : `${b}|${a}`);
        }

        const gridPoints = result.route.map(id => grid.nodes(id));
        const exitBend = [...endDock.bend].reverse();

        return [from, ...startDock.bend, ...gridPoints, ...exitBend, to];
    }

    /**
     * A* shortest path using a binary min-heap priority queue.
     * Heuristic: Manhattan distance to the goal node.
     * Replaces the previous Dijkstra O(k²) linear-scan implementation with O(k log k).
     * @param {Object} graph - Graph object {nodes, edges}
     * @param {string} startId - Start node id
     * @param {string} endId - End node id
     * @param {Function} extraCost - Optional (curId, nextId, curPt, nextPt) => number,
     *   added on top of each edge's base cost. Lets callers layer per-call costs
     *   (e.g. soft-obstacle penalties, lane surcharges) onto a graph shared across
     *   many calls, without rebuilding it. Defaults to no extra cost.
     * @returns {Object|null} Route result {route, cost} or null
     */
    shortestPath(graph, startId, endId, extraCost = () => 0) {
        // graph.nodes/edges may be plain lookup objects (small hand-built
        // graphs, e.g. in tests) or functions that compute a cell on demand
        // (the routing grid — see _buildRoutingGrid; a Proxy was tried here
        // first but its per-access trap overhead roughly doubled total A*
        // time on a 150-table schema, so plain functions are used instead).
        const getNode = typeof graph.nodes === 'function' ? graph.nodes : id => graph.nodes[id];
        const getEdges =
            typeof graph.edges === 'function' ? graph.edges : id => graph.edges[id] || [];

        const endNode = getNode(endId);
        if (!endNode) return null;

        // Manhattan distance heuristic (admissible for axis-aligned moves)
        const h = id => {
            const n = getNode(id);
            return Math.abs(n.x - endNode.x) + Math.abs(n.y - endNode.y);
        };

        const g = new Map();
        const prev = new Map();
        const closed = new Set();
        const heap = new MinHeap();

        // Note: g-values are looked up with `?? Infinity` below rather than
        // pre-initialized for every node — important once `graph` is the
        // shared routing-grid lattice (tens of thousands of nodes); A* only
        // ever touches a small fraction of them.
        g.set(startId, 0);
        heap.push({ id: startId, f: h(startId) });

        while (heap.size > 0) {
            const { id: cur } = heap.pop();
            if (cur === endId) break;
            if (closed.has(cur)) continue;
            closed.add(cur);

            const curNode = getNode(cur);
            const curG = g.get(cur);
            for (const edge of getEdges(cur)) {
                if (closed.has(edge.to)) continue;
                const cost = edge.cost + extraCost(cur, edge.to, curNode, getNode(edge.to));
                const alt = curG + cost;
                if (alt < (g.get(edge.to) ?? Infinity)) {
                    g.set(edge.to, alt);
                    prev.set(edge.to, cur);
                    heap.push({ id: edge.to, f: alt + h(edge.to) });
                }
            }
        }

        const goalCost = g.get(endId);
        if (!Number.isFinite(goalCost)) return null;

        const path = [];
        let step = endId;
        while (step) {
            path.unshift(step);
            step = prev.get(step) ?? null;
        }

        return { route: path, cost: goalCost };
    }

    /**
     * Calculate full path cost including soft-obstacle penalties.
     * @param {Array} points - Polyline points
     * @param {Array} softObstacles - Soft obstacles
     * @returns {number} Total cost
     */
    calculatePathCost(points, softObstacles = []) {
        if (!points || points.length < 2) {
            return Infinity;
        }

        let total = 0;
        for (let i = 0; i < points.length - 1; i++) {
            const a = points[i];
            const b = points[i + 1];
            total += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
            total += this.calculateSoftObstaclePenalty(a, b, softObstacles);
        }

        return total;
    }

    /**
     * Penalize segments that run close to group boundaries or through group interiors.
     * @param {Object} a - Segment start point
     * @param {Object} b - Segment end point
     * @param {Array} softObstacles - Soft obstacles
     * @returns {number} Additional segment cost
     */
    calculateSoftObstaclePenalty(a, b, softObstacles = []) {
        if (!softObstacles.length) {
            return 0;
        }

        const epsilon = 0.1;
        const isVertical = Math.abs(a.x - b.x) <= epsilon;
        const isHorizontal = Math.abs(a.y - b.y) <= epsilon;

        if (!isVertical && !isHorizontal) {
            return 0;
        }

        const minX = Math.min(a.x, b.x);
        const maxX = Math.max(a.x, b.x);
        const minY = Math.min(a.y, b.y);
        const maxY = Math.max(a.y, b.y);
        const segmentLength = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), 1);

        let penalty = 0;

        for (const rect of softObstacles) {
            const boundaryBand = Number.isFinite(rect.boundaryBand) ? rect.boundaryBand : 22;
            const borderWeight = Number.isFinite(rect.borderWeight) ? rect.borderWeight : 450;
            const interiorWeight = Number.isFinite(rect.interiorWeight) ? rect.interiorWeight : 180;

            if (isVertical) {
                const x = a.x;
                const overlapY = Math.max(0, Math.min(maxY, rect.y2) - Math.max(minY, rect.y1));
                if (overlapY <= 0) continue;

                const borderDistance = Math.min(Math.abs(x - rect.x1), Math.abs(x - rect.x2));
                if (borderDistance < boundaryBand) {
                    const closeness = (boundaryBand - borderDistance) / boundaryBand;
                    penalty += closeness * borderWeight * (overlapY / segmentLength);
                }

                if (x > rect.x1 + epsilon && x < rect.x2 - epsilon) {
                    penalty += interiorWeight * (overlapY / segmentLength);
                }
            } else if (isHorizontal) {
                const y = a.y;
                const overlapX = Math.max(0, Math.min(maxX, rect.x2) - Math.max(minX, rect.x1));
                if (overlapX <= 0) continue;

                const borderDistance = Math.min(Math.abs(y - rect.y1), Math.abs(y - rect.y2));
                if (borderDistance < boundaryBand) {
                    const closeness = (boundaryBand - borderDistance) / boundaryBand;
                    penalty += closeness * borderWeight * (overlapX / segmentLength);
                }

                if (y > rect.y1 + epsilon && y < rect.y2 - epsilon) {
                    penalty += interiorWeight * (overlapX / segmentLength);
                }
            }
        }

        return penalty;
    }

    /**
     * Check if all consecutive path segments are clear.
     * @param {Array} points - Polyline points
     * @param {Array} obstacles - Obstacles
     * @returns {boolean} True if clear
     */
    isPathClear(points, obstacles) {
        for (let i = 0; i < points.length - 1; i++) {
            if (!this.isSegmentClear(points[i], points[i + 1], obstacles)) {
                return false;
            }
        }
        return true;
    }

    /**
     * Check axis-aligned segment against obstacle rectangles.
     * @param {Object} a - Start point
     * @param {Object} b - End point
     * @param {Array} obstacles - Obstacles
     * @returns {boolean} True if unobstructed
     */
    isSegmentClear(a, b, obstacles) {
        const epsilon = 0.1;

        if (Math.abs(a.x - b.x) > epsilon && Math.abs(a.y - b.y) > epsilon) {
            return false;
        }

        const minX = Math.min(a.x, b.x);
        const maxX = Math.max(a.x, b.x);
        const minY = Math.min(a.y, b.y);
        const maxY = Math.max(a.y, b.y);

        for (const rect of obstacles) {
            // Vertical segment
            if (Math.abs(a.x - b.x) <= epsilon) {
                const x = a.x;
                if (x > rect.x1 + epsilon && x < rect.x2 - epsilon) {
                    const overlapY = maxY > rect.y1 + epsilon && minY < rect.y2 - epsilon;
                    if (overlapY) return false;
                }
            }

            // Horizontal segment
            if (Math.abs(a.y - b.y) <= epsilon) {
                const y = a.y;
                if (y > rect.y1 + epsilon && y < rect.y2 - epsilon) {
                    const overlapX = maxX > rect.x1 + epsilon && minX < rect.x2 - epsilon;
                    if (overlapX) return false;
                }
            }
        }

        return true;
    }

    /**
     * Normalize orthogonal points by dropping duplicates and collinear bends.
     * @param {Array} points - Polyline points
     * @returns {Array} Simplified points
     */
    normalizeOrthogonalPoints(points) {
        const cleaned = [];
        points.forEach(point => {
            if (!cleaned.length) {
                cleaned.push({ x: point.x, y: point.y });
                return;
            }

            const last = cleaned[cleaned.length - 1];
            if (last.x === point.x && last.y === point.y) {
                return;
            }

            cleaned.push({ x: point.x, y: point.y });
        });

        const simplified = [];
        cleaned.forEach(point => {
            simplified.push(point);
            while (simplified.length >= 3) {
                const c = simplified[simplified.length - 1];
                const b = simplified[simplified.length - 2];
                const a = simplified[simplified.length - 3];
                const collinear = (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);
                if (!collinear) break;
                simplified.splice(simplified.length - 2, 1);
            }
        });

        return simplified;
    }

    /**
     * Build a simple polyline SVG path.
     * @param {Array} points - Path points
     * @returns {string} SVG path data
     */
    createPolylinePath(points) {
        if (!points || points.length < 2) {
            return '';
        }

        let d = `M ${points[0].x} ${points[0].y}`;
        for (let i = 1; i < points.length; i++) {
            d += ` L ${points[i].x} ${points[i].y}`;
        }
        return d;
    }

    /**
     * Build rounded orthogonal path from polyline points.
     * @param {Array} points - Polyline points
     * @param {number} radius - Preferred corner radius
     * @returns {string} SVG path data
     */
    createRoundedOrthogonalPath(points, radius = 8) {
        if (!points || points.length < 2) {
            return '';
        }

        let d = `M ${points[0].x} ${points[0].y}`;

        for (let i = 1; i < points.length; i++) {
            const prev = points[i - 1];
            const current = points[i];
            const next = points[i + 1];

            if (!next) {
                d += ` L ${current.x} ${current.y}`;
                continue;
            }

            const inDx = current.x - prev.x;
            const inDy = current.y - prev.y;
            const outDx = next.x - current.x;
            const outDy = next.y - current.y;

            const inLen = Math.abs(inDx) + Math.abs(inDy);
            const outLen = Math.abs(outDx) + Math.abs(outDy);
            const corner = Math.min(radius, inLen / 2, outLen / 2);

            if (!Number.isFinite(corner) || corner < 1) {
                d += ` L ${current.x} ${current.y}`;
                continue;
            }

            const inDirX = inDx === 0 ? 0 : Math.sign(inDx);
            const inDirY = inDy === 0 ? 0 : Math.sign(inDy);
            const outDirX = outDx === 0 ? 0 : Math.sign(outDx);
            const outDirY = outDy === 0 ? 0 : Math.sign(outDy);

            const cornerStart = {
                x: current.x - inDirX * corner,
                y: current.y - inDirY * corner,
            };
            const cornerEnd = {
                x: current.x + outDirX * corner,
                y: current.y + outDirY * corner,
            };

            d += ` L ${cornerStart.x} ${cornerStart.y}`;
            d += ` Q ${current.x} ${current.y} ${cornerEnd.x} ${cornerEnd.y}`;
        }

        return d;
    }

    /**
     * Detect horizontal-vs-vertical line crossings between rendered connection paths
     * and draw white-gap bridges so lines visually pass over/under each other.
     * Only operates on axis-aligned (L command) segments.
     */
    renderBridges() {
        const paths = Array.from(this.svgLayer.querySelectorAll('path.connection-line'));
        if (paths.length < 2) return;

        // Collect all axis-aligned segments from every path
        const allSegs = [];
        paths.forEach((path, pathIdx) => {
            this.extractLineSegments(path.getAttribute('d')).forEach(seg => {
                allSegs.push({ ...seg, pathIdx });
            });
        });

        const hSegs = allSegs.filter(s => Math.abs(s.y1 - s.y2) < 1.5);
        const vSegs = allSegs.filter(s => Math.abs(s.x1 - s.x2) < 1.5);
        const gapR = 7;
        const seen = new Set();

        // Bucket vertical segments by x-position so each horizontal segment
        // only checks the verticals that could plausibly share its x-range,
        // instead of every vertical segment in the diagram (was O(h * v)).
        const BRIDGE_BUCKET = 40;
        const vBuckets = new Map();
        vSegs.forEach(vSeg => {
            const bucket = Math.floor(vSeg.x1 / BRIDGE_BUCKET);
            if (!vBuckets.has(bucket)) vBuckets.set(bucket, []);
            vBuckets.get(bucket).push(vSeg);
        });

        hSegs.forEach(hSeg => {
            const xMin = Math.min(hSeg.x1, hSeg.x2);
            const xMax = Math.max(hSeg.x1, hSeg.x2);
            const bucketMin = Math.floor(xMin / BRIDGE_BUCKET);
            const bucketMax = Math.floor(xMax / BRIDGE_BUCKET);

            for (let bucket = bucketMin; bucket <= bucketMax; bucket++) {
                const candidates = vBuckets.get(bucket);
                if (!candidates) continue;

                candidates.forEach(vSeg => {
                    if (hSeg.pathIdx === vSeg.pathIdx) return;

                    const cx = vSeg.x1;
                    const cy = hSeg.y1;
                    const yMin = Math.min(vSeg.y1, vSeg.y2);
                    const yMax = Math.max(vSeg.y1, vSeg.y2);

                    // Only count as a crossing if well inside both segments (not at endpoints)
                    if (cx <= xMin + 5 || cx >= xMax - 5 || cy <= yMin + 5 || cy >= yMax - 5)
                        return;

                    const key = `${Math.round(cx)},${Math.round(cy)}`;
                    if (seen.has(key)) return;
                    seen.add(key);

                    // White gap erases the horizontal line at the crossing
                    this.svgLayer.appendChild(
                        createSVGElement('line', {
                            class: 'bridge-line',
                            x1: cx - gapR,
                            y1: cy,
                            x2: cx + gapR,
                            y2: cy,
                            stroke: 'var(--bg-primary)',
                            'stroke-width': '5',
                            'pointer-events': 'none',
                        })
                    );

                    // Redraw the vertical segment on top so it appears to bridge over.
                    // Tagged with the vertical path's endpoints so filters dim it with its path.
                    const vPath = paths[vSeg.pathIdx];
                    this.svgLayer.appendChild(
                        createSVGElement('line', {
                            class: 'bridge-line',
                            'data-from': vPath.getAttribute('data-from'),
                            'data-to': vPath.getAttribute('data-to'),
                            'data-from-field': vPath.getAttribute('data-from-field'),
                            'data-to-field': vPath.getAttribute('data-to-field'),
                            x1: cx,
                            y1: cy - gapR + 1,
                            x2: cx,
                            y2: cy + gapR - 1,
                            stroke: 'var(--connection-color)',
                            'stroke-width': '2',
                            'pointer-events': 'none',
                        })
                    );
                });
            }
        });
    }

    /**
     * Parse SVG path data into axis-aligned line segments (M and L commands only).
     * @param {string} d - SVG path d attribute
     * @returns {Array} Segments {x1,y1,x2,y2}
     */
    extractLineSegments(d) {
        if (!d) return [];
        const segments = [];
        const tokens = d.trim().split(/\s+/);
        let cx = 0;
        let cy = 0;
        let i = 0;

        while (i < tokens.length) {
            const t = tokens[i];
            if (t === 'M') {
                cx = parseFloat(tokens[i + 1]);
                cy = parseFloat(tokens[i + 2]);
                i += 3;
            } else if (t === 'L') {
                const ex = parseFloat(tokens[i + 1]);
                const ey = parseFloat(tokens[i + 2]);
                if (Number.isFinite(ex) && Number.isFinite(ey)) {
                    segments.push({ x1: cx, y1: cy, x2: ex, y2: ey });
                }
                cx = ex;
                cy = ey;
                i += 3;
            } else if (t === 'Q') {
                // Quadratic bezier: skip control point, jump to end point
                cx = parseFloat(tokens[i + 3]);
                cy = parseFloat(tokens[i + 4]);
                i += 5;
            } else if (t === 'C') {
                // Cubic bezier: skip two control points, jump to end point
                cx = parseFloat(tokens[i + 5]);
                cy = parseFloat(tokens[i + 6]);
                i += 7;
            } else {
                i++;
            }
        }

        return segments;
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
        // Tag labels with the owning relationship so a partial re-render
        // (see renderRelationships' onlyTable option) can find and remove
        // exactly the labels belonging to a specific connection.
        const ownerAttrs = {
            'data-from': relationship.from,
            'data-to': relationship.to,
            'data-from-field': relationship.fromField,
            'data-to-field': relationship.toField,
        };

        // Start label
        if (parts[0]) {
            const startLabel = createSVGElement('text', {
                x: startPoint.x,
                y: startPoint.y - 5,
                class: 'cardinality-text',
                fill: 'var(--connection-color)',
                'font-size': '12',
                'text-anchor': 'middle',
                ...ownerAttrs,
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
                ...ownerAttrs,
                'font-size': '12',
                'text-anchor': 'middle',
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
            if (!table.element) return;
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
        this._highlightedTable = tableName;
        // Reset all highlights
        this.tables.forEach(table => {
            if (table.element) table.element.style.opacity = '0.3';
        });

        const paths = this.svgLayer.querySelectorAll('path');
        paths.forEach(path => {
            path.style.opacity = '0.2';
        });
        const overlays = this.svgLayer.querySelectorAll(
            'text.cardinality-text, line.bridge-line[data-from]'
        );
        overlays.forEach(el => {
            el.style.opacity = '0.2';
        });

        // Highlight selected table
        const selectedTable = this.tables.get(tableName);
        if (selectedTable?.element) {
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
                    if (related?.element) {
                        related.element.style.opacity = '1';
                    }
                }
            });
            overlays.forEach(el => {
                const from = el.getAttribute('data-from');
                const to = el.getAttribute('data-to');
                if (from === tableName || to === tableName) el.style.opacity = '1';
            });
        }
    }

    /**
     * Clear highlights
     */
    clearHighlights() {
        this._highlightedTable = null;
        this.tables.forEach(table => {
            if (table.element) table.element.style.opacity = '1';
        });

        const paths = this.svgLayer.querySelectorAll('path');
        paths.forEach(path => {
            path.style.opacity = '1';
            path.setAttribute('stroke-width', '2');
        });
        this.svgLayer.querySelectorAll('text.cardinality-text, line.bridge-line').forEach(el => {
            el.style.opacity = '';
        });
    }

    /**
     * Dim every table and connection element (path, cardinality label, bridge)
     * that isn't entirely within the given set of table names. Remembered so
     * it is re-applied after each re-render.
     * @param {Set<string>|null} neighbourSet - Table names to keep bright, or null to clear
     * @param {Set<string>|null} [edgeKeys] - When given, only connections whose
     *     edgeKey(from, fromField, to, toField) is in the set stay bright
     */
    setNeighbourFilter(neighbourSet, edgeKeys = null) {
        this._neighbourSet = neighbourSet;
        this._neighbourEdgeKeys = edgeKeys;
        this.tables.forEach((table, name) => {
            if (table.element)
                table.element.classList.toggle(
                    'search-dimmed',
                    !!neighbourSet && !neighbourSet.has(name)
                );
        });
        this.svgLayer.querySelectorAll('[data-from]').forEach(el => {
            const [from, to] = [el.getAttribute('data-from'), el.getAttribute('data-to')];
            const dimmed =
                !!neighbourSet &&
                (edgeKeys
                    ? !edgeKeys.has(
                          edgeKey(
                              from,
                              el.getAttribute('data-from-field'),
                              to,
                              el.getAttribute('data-to-field')
                          )
                      )
                    : !neighbourSet.has(from) || !neighbourSet.has(to));
            el.classList.toggle('search-dimmed', dimmed);
        });
    }

    /**
     * Highlight the field rows that match a search. Remembered so tables rendered
     * later (re-render, virtualization) are highlighted too.
     * @param {Object<string, string[]>|null} matches - Matching column names per table, or null to clear
     */
    setColumnMatches(matches) {
        this._columnMatches = matches;
        this.tables.forEach((table, name) => {
            if (table.element) this.applyColumnMatches(name, table.element);
        });
    }

    /**
     * Apply the current search column matches to one table element's field rows.
     * @param {string} tableName
     * @param {HTMLElement} tableEl
     */
    applyColumnMatches(tableName, tableEl) {
        const matched = this._columnMatches?.[tableName] || [];
        tableEl.querySelectorAll('.field').forEach(field => {
            field.classList.toggle(
                'search-match',
                matched.includes(field.getAttribute('data-field'))
            );
        });
    }

    /**
     * Mark added/changed tables and columns from a schema diff. Remembered so
     * tables rendered later (re-render, virtualization) are marked too.
     * @param {{tables: Object, columns: Object}|null} marks - diffMarks() result, or null to clear
     */
    setDiffHighlights(marks) {
        this._diffMarks = marks;
        this.tables.forEach((table, name) => {
            if (table.element) this.applyDiffMarks(name, table.element);
        });
    }

    /**
     * Apply the current diff marks to one table element and its field rows.
     * @param {string} tableName
     * @param {HTMLElement} tableEl
     */
    applyDiffMarks(tableName, tableEl) {
        const tableMark = this._diffMarks?.tables[tableName];
        tableEl.classList.toggle('diff-added', tableMark === 'added');
        tableEl.classList.toggle('diff-changed', tableMark === 'changed');
        const columnMarks = this._diffMarks?.columns[tableName] || {};
        tableEl.querySelectorAll('.field').forEach(field => {
            const mark = columnMarks[field.getAttribute('data-field')];
            field.classList.toggle('diff-added', mark === 'added');
            field.classList.toggle('diff-changed', mark === 'changed');
        });
    }

    /**
     * Choose readable text color for arbitrary group title backgrounds.
     * @param {string} color - CSS color string
     * @returns {string} Readable text color
     */
    getContrastingTextColor(color) {
        return pickTextColor(this.resolveCssVar(color));
    }

    /**
     * A colour as `#rrggbb`, the only form `<input type="color">` accepts.
     * @param {string} color - CSS colour or `var(--name)`
     * @returns {string} Hex colour; the accent blue if it can't be read
     */
    toHexColor(color) {
        const rgb = parseColor(this.resolveCssVar(color));
        if (!rgb) return '#4a9eff';
        return `#${[rgb.r, rgb.g, rgb.b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
    }

    // The value of a `var(--name)` colour on the root element; any other colour as given
    resolveCssVar(color) {
        const varMatch = /^var\(\s*(--[\w-]+)/.exec((color || '').trim());
        if (varMatch && typeof document !== 'undefined') {
            return getComputedStyle(document.documentElement).getPropertyValue(varMatch[1]);
        }
        return color;
    }
}

// Create singleton instance
export const diagramRenderer = new DiagramRenderer();
