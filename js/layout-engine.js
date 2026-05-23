// Layout Engine for ER Diagram Viewer

import { CONFIG, SPACING_MULTIPLIERS } from './config.js?v=20260523-3';
import { rectanglesOverlap, distance } from './utils.js?v=20260523-3';

/**
 * Layout Engine class for calculating table positions
 */
export class LayoutEngine {
    constructor() {
        this.spacing = 'normal';
        this.layoutType = 'grid';
        this.tableDimensions = new Map();
        this.renderSettings = {
            isDetailedView: true,
            columnDisplayMode: 'all',
            maxVisibleColumns: 10
        };
    }

    /**
     * Set spacing multiplier
     * @param {string} spacing - Spacing type (compact, normal, wide)
     */
    setSpacing(spacing) {
        this.spacing = spacing;
    }

    /**
     * Set layout type
     * @param {string} layoutType - Layout type (grid, circular, hierarchical)
     */
    setLayoutType(layoutType) {
        this.layoutType = layoutType;
    }

    /**
     * Set current render settings used for layout dimension estimation.
     * @param {Object} settings - Current user settings
     */
    setRenderSettings(settings = {}) {
        const maxVisible = Number.parseInt(settings.maxVisibleColumns, 10);
        this.renderSettings = {
            isDetailedView: settings.isDetailedView !== false,
            columnDisplayMode: settings.columnDisplayMode === 'key-ref-only' ? 'key-ref-only' : 'all',
            maxVisibleColumns: Number.isFinite(maxVisible) && maxVisible > 0 ? maxVisible : 10
        };

        // Table dimensions depend on render settings, so clear stale cache.
        this.tableDimensions.clear();
    }

    /**
     * Cache table dimensions
     * @param {string} tableName - Table name
     * @param {Object} dimensions - Dimensions {width, height}
     */
    cacheTableDimensions(tableName, dimensions) {
        this.tableDimensions.set(tableName, dimensions);
    }

    /**
     * Get cached table dimensions or calculate default
     * @param {string} tableName - Table name
     * @param {Object} tableData - Table data
     * @returns {Object} Dimensions {width, height}
     */
    getTableDimensions(tableName, tableData) {
        if (this.tableDimensions.has(tableName)) {
            return this.tableDimensions.get(tableName);
        }

        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const baseWidth = CONFIG.TABLE.DEFAULT_WIDTH * multiplier;

        const headerHeight = this.estimateHeaderHeight(tableData);
        const fieldHeight = this.estimateVisibleFieldHeight(tableData);
        const hintHeight = this.estimateHintHeight(tableData);
        const height = Math.max(120, headerHeight + fieldHeight + hintHeight + 4);

        const dimensions = { width: baseWidth, height };
        this.cacheTableDimensions(tableName, dimensions);
        return dimensions;
    }

    /**
     * Estimate header height using current detail mode.
     * @param {Object} tableData - Table data
     * @returns {number} Estimated height
     */
    estimateHeaderHeight(tableData) {
        let height = 52;
        if (this.isTableDetailedForLayout(tableData) && tableData?.description) {
            height += 32;
        }
        return height;
    }

    /**
     * Estimate field body height from effective visible rows under current settings.
     * @param {Object} tableData - Table data
     * @returns {number} Estimated height
     */
    estimateVisibleFieldHeight(tableData) {
        const columns = this.getVisibleColumnsForLayout(tableData);
        if (columns.length === 0) {
            return 0;
        }

        if (!this.isTableDetailedForLayout(tableData)) {
            return columns.length * 30;
        }

        return columns.reduce((total, col) => {
            return total + (col.description ? 58 : 42);
        }, 0);
    }

    /**
     * Estimate hint/footer height when some rows are hidden.
     * @param {Object} tableData - Table data
     * @returns {number} Estimated height
     */
    estimateHintHeight(tableData) {
        const totalColumns = Array.isArray(tableData?.columns) ? tableData.columns.length : 0;
        const visibleColumns = this.getVisibleColumnsForLayout(tableData);
        return totalColumns > visibleColumns.length ? 26 : 0;
    }

    /**
     * Compute columns that are effectively visible for layout purposes.
     * @param {Object} tableData - Table data
     * @returns {Array} Visible columns
     */
    getVisibleColumnsForLayout(tableData) {
        const sourceColumns = Array.isArray(tableData?.columns) ? tableData.columns : [];
        const tableView = tableData?.view || {};
        const mode = tableView.column_mode || this.renderSettings.columnDisplayMode;
        const parsedLimit = Number.parseInt(tableView.max_visible_columns, 10);
        const maxVisibleColumns = Number.isFinite(parsedLimit) && parsedLimit > 0
            ? parsedLimit
            : this.renderSettings.maxVisibleColumns;

        const filtered = mode === 'key-ref-only'
            ? sourceColumns.filter(column => column.primary_key || column.foreign_key)
            : sourceColumns;

        return filtered.slice(0, maxVisibleColumns);
    }

    /**
     * Resolve effective detail mode for a table using table view overrides.
     * @param {Object} tableData - Table data
     * @returns {boolean} True when detailed mode should be used
     */
    isTableDetailedForLayout(tableData) {
        const detailMode = tableData?.view?.detail_mode || 'auto';
        if (detailMode === 'simple') {
            return false;
        }
        if (detailMode === 'detailed') {
            return true;
        }
        return this.renderSettings.isDetailedView;
    }

    /**
     * Calculate table positions based on current layout type
     * @param {Array} tableNames - Array of table names
     * @param {Object} tablesData - Table data object
     * @param {Object} groups - Table groups
     * @returns {Object} Map of table names to positions
     */
    calculatePositions(tableNames, tablesData, groups) {
        if (!tableNames || tableNames.length === 0) {
            return {};
        }

        let positions;

        if (groups && Object.keys(groups).length > 0) {
            positions = this.calculateGroupedPositions(tableNames, tablesData, groups);
        } else {
            switch (this.layoutType) {
                case 'circular':
                    positions = this.calculateCircularLayout(tableNames, tablesData);
                    break;
                case 'hierarchical':
                    positions = this.calculateHierarchicalLayout(tableNames, tablesData);
                    break;
                case 'grid':
                default:
                    positions = this.calculateGridLayout(tableNames, tablesData);
                    break;
            }
        }

        // Detect and resolve collisions
        return this.resolveCollisions(positions, tablesData);
    }

    /**
     * Calculate grid layout
     * @param {Array} tableNames - Array of table names
     * @param {Object} tablesData - Table data object
     * @returns {Object} Map of table names to positions
     */
    calculateGridLayout(tableNames, tablesData) {
        const positions = {};
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const spacing = CONFIG.TABLE.PADDING * multiplier;

        // Calculate grid dimensions
        const cols = Math.ceil(Math.sqrt(tableNames.length));
        const baseWidth = CONFIG.TABLE.DEFAULT_WIDTH * multiplier;

        // Use per-row max height so rows don't overlap
        // First pass: assign grid cells and compute row heights
        const rowMaxHeight = {};
        tableNames.forEach((tableName, index) => {
            const row = Math.floor(index / cols);
            const dim = this.getTableDimensions(tableName, tablesData?.[tableName]);
            rowMaxHeight[row] = Math.max(rowMaxHeight[row] || 0, dim.height);
        });

        // Second pass: compute cumulative Y offsets
        const rowY = {};
        let cumulativeY = spacing;
        const rowCount = Math.ceil(tableNames.length / cols);
        for (let r = 0; r < rowCount; r++) {
            rowY[r] = cumulativeY;
            cumulativeY += (rowMaxHeight[r] || 0) + spacing;
        }

        tableNames.forEach((tableName, index) => {
            const row = Math.floor(index / cols);
            const col = index % cols;

            positions[tableName] = {
                x: col * (baseWidth + spacing) + spacing,
                y: rowY[row]
            };
        });

        return positions;
    }

    /**
     * Calculate circular layout
     * @param {Array} tableNames - Array of table names
     * @param {Object} tablesData - Table data object
     * @returns {Object} Map of table names to positions
     */
    calculateCircularLayout(tableNames, tablesData) {
        const positions = {};
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const count = tableNames.length;

        // Calculate radius based on number of tables and spacing
        const baseRadius = Math.max(300, count * 80) * multiplier;
        const centerX = baseRadius + 200;
        const centerY = baseRadius + 200;

        tableNames.forEach((tableName, index) => {
            const angle = (index / count) * 2 * Math.PI - Math.PI / 2;
            positions[tableName] = {
                x: centerX + baseRadius * Math.cos(angle),
                y: centerY + baseRadius * Math.sin(angle)
            };
        });

        return positions;
    }

    /**
     * Calculate hierarchical layout based on relationships
     * @param {Array} tableNames - Array of table names
     * @param {Object} tablesData - Table data object
     * @returns {Object} Map of table names to positions
     */
    calculateHierarchicalLayout(tableNames, tablesData) {
        const positions = {};
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const horizontalSpacing = (CONFIG.TABLE.DEFAULT_WIDTH + CONFIG.TABLE.PADDING) * multiplier;

        // Build dependency graph
        const graph = this.buildDependencyGraph(tableNames, tablesData);

        // Perform topological sort to determine levels
        const levels = this.topologicalSort(graph, tableNames);

        // Compute per-level max height for proper vertical spacing
        let cumulativeY = 100;
        levels.forEach((level, levelIndex) => {
            const startX = 100;
            let maxHeight = 0;

            level.forEach((tableName, index) => {
                const dim = this.getTableDimensions(tableName, tablesData?.[tableName]);
                maxHeight = Math.max(maxHeight, dim.height);
                positions[tableName] = {
                    x: startX + index * horizontalSpacing,
                    y: cumulativeY
                };
            });

            cumulativeY += maxHeight + CONFIG.TABLE.PADDING * multiplier;
        });

        return positions;
    }

    /**
     * Calculate grouped table positions
     * @param {Array} tableNames - Array of table names
     * @param {Object} tablesData - Table data object
     * @param {Object} groups - Table groups
     * @returns {Object} Map of table names to positions
     */
    calculateGroupedPositions(tableNames, tablesData, groups) {
        const positions = {};
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const groupSpacing = 130 * multiplier;
        const baseWidth = CONFIG.TABLE.DEFAULT_WIDTH * multiplier;
        const intraSpacing = CONFIG.TABLE.PADDING * multiplier;

        // Organize tables by group
        const groupedTables = {};
        const ungroupedTables = [];

        tableNames.forEach(tableName => {
            let assigned = false;
            Object.keys(groups).forEach(groupKey => {
                const group = groups[groupKey];
                if (group.tables && group.tables.includes(tableName)) {
                    if (!groupedTables[groupKey]) {
                        groupedTables[groupKey] = [];
                    }
                    groupedTables[groupKey].push(tableName);
                    assigned = true;
                }
            });
            if (!assigned) {
                ungroupedTables.push(tableName);
            }
        });

        // Build ordered list of groups (+ ungrouped as final entry)
        const groupEntries = Object.keys(groupedTables).map(key => ({
            key,
            tables: groupedTables[key]
        }));
        if (ungroupedTables.length > 0) {
            groupEntries.push({ key: '_ungrouped', tables: ungroupedTables });
        }

        // Pre-compute each group's internal bounding box
        const groupSizes = groupEntries.map(entry => {
            const tables = entry.tables;
            const cols = Math.ceil(Math.sqrt(tables.length));
            const rows = Math.ceil(tables.length / cols);

            // Compute per-row max height and total width
            const rowMaxH = {};
            for (let i = 0; i < tables.length; i++) {
                const r = Math.floor(i / cols);
                const dim = this.getTableDimensions(tables[i], tablesData?.[tables[i]]);
                rowMaxH[r] = Math.max(rowMaxH[r] || 0, dim.height);
            }
            let totalH = 80; // group header offset
            for (let r = 0; r < rows; r++) {
                totalH += (rowMaxH[r] || 0) + intraSpacing;
            }
            const totalW = cols * (baseWidth + intraSpacing) + 100; // 50px padding each side

            return { ...entry, width: totalW, height: totalH, cols, rowMaxH };
        });

        // Arrange groups in a grid using actual sizes.
        // Prefer wider layouts for small group counts to reduce extreme vertical stacking.
        let gridCols;
        if (groupSizes.length <= 4) {
            gridCols = groupSizes.length;
        } else if (groupSizes.length <= 8) {
            gridCols = Math.ceil(groupSizes.length * 0.66);
        } else {
            gridCols = Math.ceil(Math.sqrt(groupSizes.length));
        }

        // Compute per-grid-row max height and per-grid-col max width
        const gridRowCount = Math.ceil(groupSizes.length / gridCols);
        const gridRowMaxH = new Array(gridRowCount).fill(0);
        const gridColMaxW = new Array(gridCols).fill(0);

        groupSizes.forEach((gs, idx) => {
            const gr = Math.floor(idx / gridCols);
            const gc = idx % gridCols;
            gridRowMaxH[gr] = Math.max(gridRowMaxH[gr], gs.height);
            gridColMaxW[gc] = Math.max(gridColMaxW[gc], gs.width);
        });

        // Compute cumulative offsets
        const colX = [0];
        for (let c = 1; c < gridCols; c++) {
            colX[c] = colX[c - 1] + gridColMaxW[c - 1] + groupSpacing;
        }
        const rowY = [0];
        for (let r = 1; r < gridRowCount; r++) {
            rowY[r] = rowY[r - 1] + gridRowMaxH[r - 1] + groupSpacing;
        }

        // Position each group's tables
        groupSizes.forEach((gs, idx) => {
            const gr = Math.floor(idx / gridCols);
            const gc = idx % gridCols;
            const groupX = colX[gc];
            const groupY = rowY[gr];

            const layout = this.layoutTablesInGroup(gs.tables, tablesData, groupX, groupY);
            Object.assign(positions, layout);
        });

        return positions;
    }

    /**
     * Layout tables within a group
     * @param {Array} tableNames - Table names in group
     * @param {Object} tablesData - Table data object
     * @param {number} startX - Starting X position
     * @param {number} startY - Starting Y position
     * @returns {Object} Positions for tables in group
     */
    layoutTablesInGroup(tableNames, tablesData, startX, startY) {
        const positions = {};
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const spacing = CONFIG.TABLE.PADDING * multiplier;
        const cols = Math.ceil(Math.sqrt(tableNames.length));
        const baseWidth = CONFIG.TABLE.DEFAULT_WIDTH * multiplier;

        // Compute per-row max height
        const rowMaxHeight = {};
        tableNames.forEach((tableName, index) => {
            const row = Math.floor(index / cols);
            const dim = this.getTableDimensions(tableName, tablesData?.[tableName]);
            rowMaxHeight[row] = Math.max(rowMaxHeight[row] || 0, dim.height);
        });

        // Cumulative Y offsets within the group
        const rowCount = Math.ceil(tableNames.length / cols);
        const rowY = {};
        let cumulativeY = startY + 80; // 80px offset for group header
        for (let r = 0; r < rowCount; r++) {
            rowY[r] = cumulativeY;
            cumulativeY += (rowMaxHeight[r] || 0) + spacing;
        }

        tableNames.forEach((tableName, index) => {
            const row = Math.floor(index / cols);
            const col = index % cols;

            positions[tableName] = {
                x: startX + 50 + col * (baseWidth + spacing),
                y: rowY[row]
            };
        });

        return positions;
    }

    /**
     * Build dependency graph from table relationships
     * @param {Array} tableNames - Array of table names
     * @param {Object} tablesData - Table data object
     * @returns {Object} Adjacency list representation
     */
    buildDependencyGraph(tableNames, tablesData) {
        const graph = {};

        // Initialize graph
        tableNames.forEach(tableName => {
            graph[tableName] = { incoming: [], outgoing: [] };
        });

        // Build edges from foreign keys
        tableNames.forEach(tableName => {
            const tableData = tablesData[tableName];
            if (tableData && tableData.columns) {
                tableData.columns.forEach(column => {
                    if (column.foreign_key && column.foreign_key.table) {
                        const targetTable = column.foreign_key.table;
                        if (graph[targetTable]) {
                            graph[tableName].outgoing.push(targetTable);
                            graph[targetTable].incoming.push(tableName);
                        }
                    }
                });
            }
        });

        return graph;
    }

    /**
     * Topological sort to determine table levels
     * @param {Object} graph - Dependency graph
     * @param {Array} tableNames - Array of table names
     * @returns {Array} Array of levels, each containing table names
     */
    topologicalSort(graph, tableNames) {
        const levels = [];
        const visited = new Set();
        const inDegree = {};

        // Calculate in-degrees
        tableNames.forEach(tableName => {
            inDegree[tableName] = graph[tableName].incoming.length;
        });

        // Process tables level by level
        while (visited.size < tableNames.length) {
            const currentLevel = [];

            // Find all tables with in-degree 0 that haven't been visited
            tableNames.forEach(tableName => {
                if (!visited.has(tableName) && inDegree[tableName] === 0) {
                    currentLevel.push(tableName);
                }
            });

            // If no tables found, break to avoid infinite loop (circular dependencies)
            if (currentLevel.length === 0) {
                // Add remaining tables to a final level
                tableNames.forEach(tableName => {
                    if (!visited.has(tableName)) {
                        currentLevel.push(tableName);
                    }
                });
            }

            // Add current level and mark as visited
            levels.push(currentLevel);
            currentLevel.forEach(tableName => {
                visited.add(tableName);
                // Decrease in-degree for dependent tables
                graph[tableName].outgoing.forEach(dependent => {
                    inDegree[dependent]--;
                });
            });

            if (currentLevel.length === 0) break;
        }

        return levels;
    }

    /**
     * Detect and resolve collisions between tables
     * @param {Object} positions - Initial positions
     * @param {Object} tablesData - Table data object
     * @returns {Object} Adjusted positions
     */
    resolveCollisions(positions, tablesData) {
        const tableNames = Object.keys(positions);
        const maxIterations = 140;
        let iteration = 0;

        while (iteration < maxIterations) {
            let hasCollision = false;

            for (let i = 0; i < tableNames.length; i++) {
                for (let j = i + 1; j < tableNames.length; j++) {
                    const table1 = tableNames[i];
                    const table2 = tableNames[j];

                    const pos1 = positions[table1];
                    const pos2 = positions[table2];

                    const dim1 = this.getTableDimensions(table1, tablesData[table1]);
                    const dim2 = this.getTableDimensions(table2, tablesData[table2]);

                    if (this.checkCollision(pos1, dim1, pos2, dim2)) {
                        hasCollision = true;
                        this.separateTables(table1, table2, pos1, dim1, pos2, dim2, positions[table1], positions[table2]);
                    }
                }
            }

            if (!hasCollision) break;
            iteration++;
        }

        return positions;
    }

    /**
     * Check if two tables collide
     * @param {Object} pos1 - Position of table 1
     * @param {Object} dim1 - Dimensions of table 1
     * @param {Object} pos2 - Position of table 2
     * @param {Object} dim2 - Dimensions of table 2
     * @returns {boolean} True if collision detected
     */
    checkCollision(pos1, dim1, pos2, dim2) {
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const padding = CONFIG.TABLE.PADDING * multiplier;

        return rectanglesOverlap(
            { x: pos1.x, y: pos1.y, width: dim1.width + padding, height: dim1.height + padding },
            { x: pos2.x, y: pos2.y, width: dim2.width + padding, height: dim2.height + padding }
        );
    }

    /**
     * Separate two colliding tables
     * @param {Object} pos1 - Position of table 1
     * @param {Object} dim1 - Dimensions of table 1
     * @param {Object} pos2 - Position of table 2
     * @param {Object} dim2 - Dimensions of table 2
     * @param {Object} out1 - Output position for table 1
     * @param {Object} out2 - Output position for table 2
     */
    separateTables(tableName1, tableName2, pos1, dim1, pos2, dim2, out1, out2) {
        const center1 = { x: pos1.x + dim1.width / 2, y: pos1.y + dim1.height / 2 };
        const center2 = { x: pos2.x + dim2.width / 2, y: pos2.y + dim2.height / 2 };

        const dx = center2.x - center1.x;
        const dy = center2.y - center1.y;
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const gap = CONFIG.TABLE.PADDING * multiplier;

        const left1 = pos1.x;
        const right1 = pos1.x + dim1.width;
        const top1 = pos1.y;
        const bottom1 = pos1.y + dim1.height;

        const left2 = pos2.x;
        const right2 = pos2.x + dim2.width;
        const top2 = pos2.y;
        const bottom2 = pos2.y + dim2.height;

        const overlapX = Math.min(right1 + gap, right2 + gap) - Math.max(left1 - gap, left2 - gap);
        const overlapY = Math.min(bottom1 + gap, bottom2 + gap) - Math.max(top1 - gap, top2 - gap);

        if (overlapX <= 0 || overlapY <= 0) {
            return;
        }

        if (overlapX < overlapY) {
            const push = overlapX / 2 + 1;
            if (dx >= 0) {
                out1.x -= push;
                out2.x += push;
            } else {
                out1.x += push;
                out2.x -= push;
            }
            return;
        }

        const push = overlapY / 2 + 1;
        if (dy >= 0) {
            out1.y -= push;
            out2.y += push;
        } else {
            out1.y += push;
            out2.y -= push;
        }
    }

    /**
     * Calculate bounding box for a group of tables
     * @param {Array} tableNames - Tables in group
     * @param {Object} positions - Table positions
     * @param {Object} tablesData - Table data
     * @returns {Object} Bounding box {x, y, width, height}
     */
    calculateGroupBounds(tableNames, positions, tablesData) {
        if (tableNames.length === 0) {
            return { x: 0, y: 0, width: 0, height: 0 };
        }

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        tableNames.forEach(tableName => {
            if (positions[tableName]) {
                const pos = positions[tableName];
                const dim = this.getTableDimensions(tableName, tablesData[tableName]);

                minX = Math.min(minX, pos.x);
                minY = Math.min(minY, pos.y);
                maxX = Math.max(maxX, pos.x + dim.width);
                maxY = Math.max(maxY, pos.y + dim.height);
            }
        });

        const padding = 55;
        return {
            x: minX - padding,
            y: minY - padding,
            width: maxX - minX + padding * 2,
            height: maxY - minY + padding * 2
        };
    }

    /**
     * Optimize layout by minimizing connection lengths
     * @param {Object} positions - Current positions
     * @param {Object} tablesData - Table data
     * @param {Array} relationships - Relationship array
     * @returns {Object} Optimized positions
     */
    optimizeLayout(positions, tablesData, relationships, groups = null) {
        // In grouped mode, force-directed optimization can destroy readability.
        // Use a group-level force pass that keeps tables inside their groups.
        const tableNames = Object.keys(positions);
        if (groups && Object.keys(groups).length > 0) {
            return this.optimizeGroupedLayout(positions, tablesData, relationships, groups);
        }

        const original = JSON.parse(JSON.stringify(positions));
        const iterations = 18;
        const learningRate = 0.18;
        const springBack = 0.08;
        const maxStep = 14;

        for (let iter = 0; iter < iterations; iter++) {
            const forces = {};

            // Initialize forces
            tableNames.forEach(tableName => {
                forces[tableName] = { x: 0, y: 0 };
            });

            // Calculate attractive forces from relationships
            relationships.forEach(rel => {
                if (positions[rel.from] && positions[rel.to]) {
                    const from = positions[rel.from];
                    const to = positions[rel.to];

                    const dim1 = this.getTableDimensions(rel.from, tablesData[rel.from]);
                    const dim2 = this.getTableDimensions(rel.to, tablesData[rel.to]);

                    const center1 = { x: from.x + dim1.width / 2, y: from.y + dim1.height / 2 };
                    const center2 = { x: to.x + dim2.width / 2, y: to.y + dim2.height / 2 };

                    const dx = center2.x - center1.x;
                    const dy = center2.y - center1.y;
                    const dist = Math.sqrt(dx * dx + dy * dy) || 1;

                    // Attractive force proportional to distance
                    const force = dist * 0.01;
                    forces[rel.from].x += (dx / dist) * force;
                    forces[rel.from].y += (dy / dist) * force;
                    forces[rel.to].x -= (dx / dist) * force;
                    forces[rel.to].y -= (dy / dist) * force;
                }
            });

            // Calculate repulsive forces between all tables
            for (let i = 0; i < tableNames.length; i++) {
                for (let j = i + 1; j < tableNames.length; j++) {
                    const table1 = tableNames[i];
                    const table2 = tableNames[j];

                    const pos1 = positions[table1];
                    const pos2 = positions[table2];

                    const dim1 = this.getTableDimensions(table1, tablesData[table1]);
                    const dim2 = this.getTableDimensions(table2, tablesData[table2]);

                    const center1 = { x: pos1.x + dim1.width / 2, y: pos1.y + dim1.height / 2 };
                    const center2 = { x: pos2.x + dim2.width / 2, y: pos2.y + dim2.height / 2 };

                    const dx = center2.x - center1.x;
                    const dy = center2.y - center1.y;
                    const dist = Math.sqrt(dx * dx + dy * dy) || 1;

                    // Repulsive force inversely proportional to distance
                    const force = 10000 / (dist * dist);
                    forces[table1].x -= (dx / dist) * force;
                    forces[table1].y -= (dy / dist) * force;
                    forces[table2].x += (dx / dist) * force;
                    forces[table2].y += (dy / dist) * force;
                }
            }

            // Apply forces
            tableNames.forEach(tableName => {
                // Keep optimization stable by pulling towards original position.
                const springX = (original[tableName].x - positions[tableName].x) * springBack;
                const springY = (original[tableName].y - positions[tableName].y) * springBack;

                const stepX = Math.max(-maxStep, Math.min(maxStep, forces[tableName].x * learningRate + springX));
                const stepY = Math.max(-maxStep, Math.min(maxStep, forces[tableName].y * learningRate + springY));

                positions[tableName].x += stepX;
                positions[tableName].y += stepY;

                // Keep positions positive
                positions[tableName].x = Math.max(50, positions[tableName].x);
                positions[tableName].y = Math.max(50, positions[tableName].y);
            });

            // Resolve collisions each iteration to prevent accumulation of overlaps.
            this.resolveCollisions(positions, tablesData);
        }

        return positions;
    }

    /**
     * Optimize grouped layouts by moving whole groups using relationship forces.
     * Internal table arrangement per group stays intact.
     * @param {Object} positions - Current table positions
     * @param {Object} tablesData - Table definitions
     * @param {Array} relationships - Relationship array
     * @param {Object} groups - Group definitions
     * @returns {Object} Optimized positions
     */
    optimizeGroupedLayout(positions, tablesData, relationships, groups) {
        const optimized = JSON.parse(JSON.stringify(positions));
        const groupByTable = {};

        Object.keys(groups).forEach(groupKey => {
            const tables = groups[groupKey]?.tables || [];
            tables.forEach(tableName => {
                groupByTable[tableName] = groupKey;
            });
        });

        Object.keys(optimized).forEach(tableName => {
            if (!groupByTable[tableName]) {
                groupByTable[tableName] = '_ungrouped';
            }
        });

        const groupMembers = {};
        Object.keys(groupByTable).forEach(tableName => {
            const groupKey = groupByTable[tableName];
            if (!groupMembers[groupKey]) {
                groupMembers[groupKey] = [];
            }
            groupMembers[groupKey].push(tableName);
        });

        const makeGroupBox = (groupKey) => {
            const members = groupMembers[groupKey] || [];
            if (members.length === 0) {
                return { x: 0, y: 0, width: 0, height: 0 };
            }

            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;

            members.forEach(tableName => {
                const pos = optimized[tableName];
                const dim = this.getTableDimensions(tableName, tablesData[tableName]);
                minX = Math.min(minX, pos.x);
                minY = Math.min(minY, pos.y);
                maxX = Math.max(maxX, pos.x + dim.width);
                maxY = Math.max(maxY, pos.y + dim.height);
            });

            const padding = 50;
            return {
                x: minX - padding,
                y: minY - padding,
                width: maxX - minX + padding * 2,
                height: maxY - minY + padding * 2
            };
        };

        const groupBoxes = {};
        Object.keys(groupMembers).forEach(groupKey => {
            groupBoxes[groupKey] = makeGroupBox(groupKey);
        });

        const groupEdges = {};
        const addEdgeWeight = (a, b) => {
            if (a === b) return;
            const key = a < b ? `${a}|${b}` : `${b}|${a}`;
            groupEdges[key] = (groupEdges[key] || 0) + 1;
        };

        relationships.forEach(rel => {
            const fromGroup = groupByTable[rel.from] || '_ungrouped';
            const toGroup = groupByTable[rel.to] || '_ungrouped';
            addEdgeWeight(fromGroup, toGroup);
        });

        const iterationCount = 36;
        const groupKeys = Object.keys(groupBoxes);

        for (let iter = 0; iter < iterationCount; iter++) {
            const forces = {};
            groupKeys.forEach(groupKey => {
                forces[groupKey] = { x: 0, y: 0 };
            });

            // Attractive force for connected groups.
            Object.keys(groupEdges).forEach(edgeKey => {
                const [g1, g2] = edgeKey.split('|');
                const weight = groupEdges[edgeKey];
                const b1 = groupBoxes[g1];
                const b2 = groupBoxes[g2];
                if (!b1 || !b2) return;

                const c1 = { x: b1.x + b1.width / 2, y: b1.y + b1.height / 2 };
                const c2 = { x: b2.x + b2.width / 2, y: b2.y + b2.height / 2 };
                const dx = c2.x - c1.x;
                const dy = c2.y - c1.y;
                const dist = Math.sqrt(dx * dx + dy * dy) || 1;
                const force = Math.min(40, Math.max(8, (dist / 180) * weight));

                forces[g1].x += (dx / dist) * force;
                forces[g1].y += (dy / dist) * force;
                forces[g2].x -= (dx / dist) * force;
                forces[g2].y -= (dy / dist) * force;
            });

            // Repel all groups from each other.
            for (let i = 0; i < groupKeys.length; i++) {
                for (let j = i + 1; j < groupKeys.length; j++) {
                    const g1 = groupKeys[i];
                    const g2 = groupKeys[j];
                    const b1 = groupBoxes[g1];
                    const b2 = groupBoxes[g2];

                    const c1 = { x: b1.x + b1.width / 2, y: b1.y + b1.height / 2 };
                    const c2 = { x: b2.x + b2.width / 2, y: b2.y + b2.height / 2 };
                    const dx = c2.x - c1.x;
                    const dy = c2.y - c1.y;
                    const dist = Math.sqrt(dx * dx + dy * dy) || 1;

                    const repel = 3000 / (dist * dist);
                    forces[g1].x -= (dx / dist) * repel;
                    forces[g1].y -= (dy / dist) * repel;
                    forces[g2].x += (dx / dist) * repel;
                    forces[g2].y += (dy / dist) * repel;
                }
            }

            // Apply group movement as table deltas.
            groupKeys.forEach(groupKey => {
                const fx = Math.max(-18, Math.min(18, forces[groupKey].x * 0.24));
                const fy = Math.max(-18, Math.min(18, forces[groupKey].y * 0.24));

                if (Math.abs(fx) < 0.3 && Math.abs(fy) < 0.3) {
                    return;
                }

                (groupMembers[groupKey] || []).forEach(tableName => {
                    optimized[tableName].x = Math.max(40, optimized[tableName].x + fx);
                    optimized[tableName].y = Math.max(40, optimized[tableName].y + fy);
                });

                groupBoxes[groupKey] = makeGroupBox(groupKey);
            });

            // Resolve group overlap after movement.
            const minGroupGap = 36;
            for (let i = 0; i < groupKeys.length; i++) {
                for (let j = i + 1; j < groupKeys.length; j++) {
                    const g1 = groupKeys[i];
                    const g2 = groupKeys[j];
                    const b1 = groupBoxes[g1];
                    const b2 = groupBoxes[g2];

                    const overlapX = Math.min(b1.x + b1.width + minGroupGap, b2.x + b2.width + minGroupGap) - Math.max(b1.x - minGroupGap, b2.x - minGroupGap);
                    const overlapY = Math.min(b1.y + b1.height + minGroupGap, b2.y + b2.height + minGroupGap) - Math.max(b1.y - minGroupGap, b2.y - minGroupGap);

                    if (overlapX <= 0 || overlapY <= 0) continue;

                    const c1x = b1.x + b1.width / 2;
                    const c1y = b1.y + b1.height / 2;
                    const c2x = b2.x + b2.width / 2;
                    const c2y = b2.y + b2.height / 2;

                    let shiftX = 0;
                    let shiftY = 0;

                    if (overlapX < overlapY) {
                        shiftX = overlapX / 2 + 2;
                        if (c1x <= c2x) {
                            shiftX = -shiftX;
                        }
                    } else {
                        shiftY = overlapY / 2 + 2;
                        if (c1y <= c2y) {
                            shiftY = -shiftY;
                        }
                    }

                    (groupMembers[g1] || []).forEach(tableName => {
                        optimized[tableName].x = Math.max(40, optimized[tableName].x + shiftX);
                        optimized[tableName].y = Math.max(40, optimized[tableName].y + shiftY);
                    });
                    (groupMembers[g2] || []).forEach(tableName => {
                        optimized[tableName].x = Math.max(40, optimized[tableName].x - shiftX);
                        optimized[tableName].y = Math.max(40, optimized[tableName].y - shiftY);
                    });

                    groupBoxes[g1] = makeGroupBox(g1);
                    groupBoxes[g2] = makeGroupBox(g2);
                }
            }
        }

        return this.resolveCollisions(optimized, tablesData);
    }
}

// Create singleton instance
export const layoutEngine = new LayoutEngine();
