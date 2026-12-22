// Layout Engine for ER Diagram Viewer

import { CONFIG, SPACING_MULTIPLIERS } from './config.js?v=20261222-202';
import { rectanglesOverlap, tableForeignKeys } from './utils.js?v=20261222-202';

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
            maxVisibleColumns: 10,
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
     * Whether the current layout arranges tables in FK layers (Hierarchical or ELK)
     * @returns {boolean}
     */
    isLayeredLayout() {
        return this.layoutType === 'hierarchical' || this.layoutType === 'elk';
    }

    /**
     * Set current render settings used for layout dimension estimation.
     * @param {Object} settings - Current user settings
     */
    setRenderSettings(settings = {}) {
        const maxVisible = Number.parseInt(settings.maxVisibleColumns, 10);
        this.renderSettings = {
            isDetailedView: settings.isDetailedView !== false,
            columnDisplayMode:
                settings.columnDisplayMode === 'key-ref-only' ? 'key-ref-only' : 'all',
            maxVisibleColumns: Number.isFinite(maxVisible) && maxVisible > 0 ? maxVisible : 10,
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
        const maxVisibleColumns =
            Number.isFinite(parsedLimit) && parsedLimit > 0
                ? parsedLimit
                : this.renderSettings.maxVisibleColumns;

        // Columns in a table-level (composite) FK count as FK columns, as in the renderer
        const compositeFkColumns = new Set(
            tableForeignKeys(tableData)
                .filter(fk => fk.tableLevel)
                .flatMap(fk => fk.columns)
        );
        const filtered =
            mode === 'key-ref-only'
                ? sourceColumns.filter(
                      column =>
                          column.primary_key ||
                          column.foreign_key ||
                          compositeFkColumns.has(column.name)
                  )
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

        // Grouped layouts resolve their own (group-aware) collisions internally,
        // since a generic global pass here could push a member out of its group.
        if (groups && Object.keys(groups).length > 0) {
            return this.calculateGroupedPositions(tableNames, tablesData, groups);
        }

        let positions;
        let collisionOptions = {};
        switch (this.layoutType) {
            case 'circular':
                positions = this.calculateCircularLayout(tableNames, tablesData);
                break;
            case 'hierarchical':
                positions = this.calculateHierarchicalLayout(tableNames, tablesData);
                // X-only push preserves the layer bands the Sugiyama pipeline built.
                collisionOptions = { axis: 'x' };
                break;
            case 'grid':
            default:
                positions = this.calculateGridLayout(tableNames, tablesData);
                break;
        }

        return this.resolveCollisions(positions, tablesData, collisionOptions);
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
                y: rowY[row],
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
        if (tableNames.length === 0) return positions;
        const multiplier = SPACING_MULTIPLIERS[this.spacing];

        const dims = {};
        let slot = 0;
        tableNames.forEach(name => {
            dims[name] = this.getTableDimensions(name, tablesData?.[name]);
            slot = Math.max(slot, Math.hypot(dims[name].width, dims[name].height));
        });
        // Centres a full diagonal apart can never overlap, whatever the table sizes
        slot += 40 * multiplier;

        // Highest-degree tables first so hubs land on the innermost ring
        const adjacency = this._buildAdjacency(tableNames, tablesData);
        const byDegree = [...tableNames].sort((a, b) => adjacency[b].size - adjacency[a].size);
        const rings = this._partitionCircularRings(byDegree, slot);

        const maxRadius = rings[rings.length - 1].radius;
        const centerX = maxRadius + slot / 2 + 200;
        const centerY = centerX;

        rings.forEach(({ names, radius }) => {
            const ordered = this._orderByConnectivity(names, adjacency);
            ordered.forEach((tableName, index) => {
                const angle = (index / ordered.length) * 2 * Math.PI - Math.PI / 2;
                const { width, height } = dims[tableName];
                positions[tableName] = {
                    x: centerX + radius * Math.cos(angle) - width / 2,
                    y: centerY + radius * Math.sin(angle) - height / 2,
                };
            });
        });

        return positions;
    }

    /**
     * Tables one FK hop from tableName in either direction: the tables it references
     * and the tables that reference it. A self-reference adds no neighbour.
     * @param {string} tableName - Focused table
     * @param {Object} tablesData - Table data object
     * @returns {Array} Neighbour names in table order
     */
    collectNeighbours(tableName, tablesData) {
        const names = Object.keys(tablesData || {});
        const neighbours = new Set();
        this._extractFkEdges(names, tablesData).forEach(({ from, to }) => {
            if (from === tableName) neighbours.add(to);
            if (to === tableName) neighbours.add(from);
        });
        return names.filter(name => neighbours.has(name));
    }

    /**
     * Radial focus layout: the centre table in the middle and its neighbours on
     * rings around it, far enough out that no table overlaps the centre.
     * @param {string} centreName - Table to place in the centre
     * @param {Array} neighbourNames - Tables to place on the ring(s)
     * @param {Object} tablesData - Table data object
     * @returns {Object} Map of table names to positions
     */
    calculateRadialLayout(centreName, neighbourNames, tablesData) {
        const positions = {};
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const allNames = [centreName, ...neighbourNames];

        const dims = {};
        let slot = 0;
        allNames.forEach(name => {
            dims[name] = this.getTableDimensions(name, tablesData?.[name]);
            slot = Math.max(slot, Math.hypot(dims[name].width, dims[name].height));
        });
        // Centres a full diagonal apart can never overlap, whatever the table sizes
        slot += 40 * multiplier;

        const rings =
            neighbourNames.length > 0 ? this._partitionCircularRings(neighbourNames, slot) : [];
        // The innermost ring must also clear the centre table
        rings.forEach(ring => {
            ring.radius = Math.max(ring.radius, slot);
        });

        const maxRadius = rings.length > 0 ? rings[rings.length - 1].radius : 0;
        const centerX = maxRadius + slot / 2 + 200;
        const centerY = centerX;
        const place = (name, x, y) => {
            positions[name] = { x: x - dims[name].width / 2, y: y - dims[name].height / 2 };
        };

        place(centreName, centerX, centerY);

        const adjacency = this._buildAdjacency(allNames, tablesData);
        rings.forEach(({ names, radius }) => {
            const ordered = this._orderByConnectivity(names, adjacency);
            ordered.forEach((name, index) => {
                const angle = (index / ordered.length) * 2 * Math.PI - Math.PI / 2;
                place(name, centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle));
            });
        });

        return positions;
    }

    /**
     * Undirected FK adjacency (table → Set of neighbours) for the given tables.
     */
    _buildAdjacency(tableNames, tablesData) {
        const adjacency = {};
        tableNames.forEach(name => {
            adjacency[name] = new Set();
        });
        this._extractFkEdges(tableNames, tablesData).forEach(({ from, to }) => {
            adjacency[from].add(to);
            adjacency[to].add(from);
        });
        return adjacency;
    }

    /**
     * Split degree-sorted tables into concentric rings. A single ring is used up
     * to CIRCULAR_MAX_SINGLE_RING tables; beyond that each ring is one slot
     * further out and holds as many tables as fit on its circumference.
     * @returns {Array} [{names, radius}] innermost first
     */
    _partitionCircularRings(sortedNames, slot) {
        // Radius at which n slots fit end to end (chord between neighbours >= slot)
        const radiusFor = n => (n < 2 ? 0 : slot / (2 * Math.sin(Math.PI / n)));
        const MAX_SINGLE_RING = 24;
        if (sortedNames.length <= MAX_SINGLE_RING) {
            return [{ names: sortedNames, radius: radiusFor(sortedNames.length) }];
        }

        const rings = [];
        let remaining = sortedNames;
        let radius = radiusFor(8);
        while (remaining.length > 0) {
            const capacity = Math.floor(Math.PI / Math.asin(Math.min(1, slot / (2 * radius))));
            rings.push({ names: remaining.slice(0, capacity), radius });
            remaining = remaining.slice(capacity);
            radius += slot;
        }
        return rings;
    }

    /**
     * Order tables so FK-connected ones are adjacent (greedy nearest-neighbour):
     * start at a least-connected linked table (an end of any chain), then repeatedly take the table with the
     * most links to the previous one, falling back to links with any placed table.
     */
    _orderByConnectivity(names, adjacency) {
        const remaining = new Set(names);
        const placed = new Set();
        const ordered = [];
        let last = null;
        while (remaining.size > 0) {
            let best = null,
                bestScore = -1;
            for (const candidate of remaining) {
                const links = adjacency[candidate];
                let score = last && links.has(last) ? 1000 : 0;
                links.forEach(n => {
                    if (placed.has(n)) score += 1;
                });
                if (last === null) score = links.size ? 1000 - links.size : 0;
                if (score > bestScore) {
                    bestScore = score;
                    best = candidate;
                }
            }
            ordered.push(best);
            placed.add(best);
            remaining.delete(best);
            last = best;
        }
        return ordered;
    }

    /**
     * Calculate hierarchical layout using a Sugiyama-style pipeline:
     *   1. Split the FK graph into connected components (laid out independently)
     *   2. Per component: assign layers (longest-path + tightening + width
     *      balancing), split long edges into dummy-node chains, minimize
     *      crossings (barycentric + transpose), assign coordinates with
     *      measured widths + median alignment
     *   3. Shelf-pack the finished component blocks side by side
     * @param {Array} tableNames - Array of table names
     * @param {Object} tablesData - Table data object
     * @returns {Object} Map of table names to positions
     */
    calculateHierarchicalLayout(tableNames, tablesData) {
        const blocks = this._hierarchicalComponentBlocks(tableNames, tablesData);
        blocks.sort((a, b) => b.height - a.height);
        return this._packBlocks(blocks, 80, 80);
    }

    /**
     * Extract deduplicated directed FK edges (FK-owner → referenced table)
     * restricted to the given table set.
     * @param {Array} tableNames
     * @param {Object} tablesData
     * @returns {Array} [{from, to}]
     */
    _extractFkEdges(tableNames, tablesData) {
        const nameSet = new Set(tableNames);
        const seen = new Set();
        const edges = [];
        tableNames.forEach(name => {
            tableForeignKeys(tablesData?.[name]).forEach(fk => {
                const target = fk.refTable;
                const key = `${name}→${target}`;
                if (target && nameSet.has(target) && target !== name && !seen.has(key)) {
                    seen.add(key);
                    edges.push({ from: name, to: target });
                }
            });
        });
        return edges;
    }

    /**
     * Split tables into connected components of the (undirected) FK graph.
     * @param {Array} tableNames
     * @param {Array} edges - [{from, to}]
     * @returns {Array} Array of table-name arrays
     */
    _connectedComponents(tableNames, edges) {
        const adj = new Map(tableNames.map(n => [n, []]));
        edges.forEach(({ from, to }) => {
            adj.get(from)?.push(to);
            adj.get(to)?.push(from);
        });

        const seen = new Set();
        const components = [];
        tableNames.forEach(start => {
            if (seen.has(start)) return;
            const component = [];
            const queue = [start];
            seen.add(start);
            while (queue.length > 0) {
                const node = queue.pop();
                component.push(node);
                (adj.get(node) || []).forEach(nb => {
                    if (!seen.has(nb)) {
                        seen.add(nb);
                        queue.push(nb);
                    }
                });
            }
            components.push(component);
        });
        return components;
    }

    /**
     * Run the per-component Sugiyama pipeline over every connected component.
     * @param {Array} tableNames
     * @param {Object} tablesData
     * @returns {Array} Normalized blocks [{positions, width, height}]
     */
    _hierarchicalComponentBlocks(tableNames, tablesData) {
        const edges = this._extractFkEdges(tableNames, tablesData);
        return this._connectedComponents(tableNames, edges).map(component => {
            const memberSet = new Set(component);
            const componentEdges = edges.filter(e => memberSet.has(e.from) && memberSet.has(e.to));
            return this._layoutHierarchicalComponent(component, componentEdges, tablesData);
        });
    }

    /**
     * Lay out one connected component and return it as a normalized block.
     * @param {Array} names - Component table names
     * @param {Array} edges - FK edges within the component
     * @param {Object} tablesData
     * @param {Object} [gaps] - Optional {gapX, gapY} overrides
     * @returns {Object} {positions, width, height} with positions at origin (0,0)
     */
    _layoutHierarchicalComponent(names, edges, tablesData, gaps = null) {
        const maxPerLayer = Math.max(4, Math.ceil(Math.sqrt(names.length)) + 2);
        const layers = this._balanceLayers(
            this._tightenLayers(this._assignSugiyamaLayers(names, edges), edges),
            edges,
            maxPerLayer
        );
        const {
            layers: orderedLayers,
            segments,
            dummyNodes,
        } = this._insertDummyNodes(layers, edges);
        this._minimizeCrossings(orderedLayers, segments);
        this._transposeLayers(orderedLayers, segments);
        return this._assignHierarchicalCoords(
            orderedLayers,
            segments,
            dummyNodes,
            tablesData,
            gaps
        );
    }

    /**
     * Pull nodes down towards their nearest successor so edges from sources
     * placed too high by longest-path layering get shorter (fewer dummies,
     * more vertical edges). Layers left empty by the moves are dropped.
     * @param {Array} layers - Layer arrays from _assignSugiyamaLayers
     * @param {Array} edges - [{from, to}]
     * @returns {Array} Tightened layer arrays
     */
    _tightenLayers(layers, edges) {
        const layerOf = new Map();
        layers.forEach((layer, i) => layer.forEach(n => layerOf.set(n, i)));

        const forwardSuccs = new Map();
        edges.forEach(({ from, to }) => {
            if (layerOf.get(to) > layerOf.get(from)) {
                if (!forwardSuccs.has(from)) forwardSuccs.set(from, []);
                forwardSuccs.get(from).push(to);
            }
        });

        for (let pass = 0; pass < 3; pass++) {
            let moved = false;
            layerOf.forEach((layer, node) => {
                const succs = forwardSuccs.get(node);
                if (!succs || succs.length === 0) return;
                const target = Math.min(...succs.map(s => layerOf.get(s))) - 1;
                if (target > layer) {
                    layerOf.set(node, target);
                    moved = true;
                }
            });
            if (!moved) break;
        }

        const maxLayer = Math.max(...layerOf.values(), 0);
        const rebucketed = Array.from({ length: maxLayer + 1 }, () => []);
        layers.flat().forEach(n => rebucketed[layerOf.get(n)].push(n));
        return rebucketed.filter(layer => layer.length > 0);
    }

    /**
     * Balance layer widths with a Coffman–Graham-style width bound so
     * fan-in-heavy schemas don't produce one enormous layer. Nodes are
     * scheduled bottom-up onto the lowest layer that is at or above their
     * current layer, above all their successors, and not yet full. Nodes tied
     * to a predecessor in the layer directly above keep their slot first;
     * the rest (typically FK-owning leaf tables) overflow upward, and the
     * resulting long edges become dummy chains like any other.
     * @param {Array} layers - Layer arrays from _tightenLayers
     * @param {Array} edges - [{from, to}]
     * @param {number} maxPerLayer - Maximum nodes per layer
     * @returns {Array} Balanced layer arrays (input returned if none is overfull)
     */
    _balanceLayers(layers, edges, maxPerLayer) {
        if (layers.every(layer => layer.length <= maxPerLayer)) return layers;

        const pref = new Map();
        layers.forEach((layer, i) => layer.forEach(n => pref.set(n, i)));

        // Only forward edges constrain layering; back-edges are ignored downstream
        const succs = new Map([...pref.keys()].map(n => [n, []]));
        const slack = new Map([...pref.keys()].map(n => [n, Infinity]));
        edges.forEach(({ from, to }) => {
            if (pref.get(to) > pref.get(from)) {
                succs.get(from).push(to);
                slack.set(to, Math.min(slack.get(to), pref.get(to) - pref.get(from) - 1));
            }
        });

        // levelOf counts layers up from the bottom
        const levelOf = new Map();
        const balanced = [];
        let pending = [];
        for (let k = 0; levelOf.size < pref.size; k++) {
            const l = layers.length - 1 - k;
            const candidates = l >= 0 ? pending.concat(layers[l]) : pending;
            const ready = candidates.filter(n => succs.get(n).every(s => levelOf.get(s) < k));
            // Round-robin over shared successors so each row of an overflowing
            // fan-in spreads across all its targets instead of a staircase
            const seen = new Map();
            const rank = new Map();
            ready.forEach(n => {
                const anchor = succs.get(n)[0] ?? n;
                rank.set(n, seen.get(anchor) ?? 0);
                seen.set(anchor, rank.get(n) + 1);
            });
            ready.sort(
                (a, b) =>
                    slack.get(a) - slack.get(b) ||
                    rank.get(a) - rank.get(b) ||
                    pref.get(b) - pref.get(a)
            );

            const placed = ready.slice(0, maxPerLayer);
            placed.forEach(n => levelOf.set(n, k));
            balanced.unshift(placed);
            pending = candidates.filter(n => !levelOf.has(n));
        }
        return balanced.filter(layer => layer.length > 0);
    }

    /**
     * Split edges spanning more than one layer into chains of invisible dummy
     * nodes so crossing minimisation can see (and straighten) long edges.
     * Back-edges (cycles) are excluded from the layered ordering.
     * @param {Array} layers - Layer arrays (not modified)
     * @param {Array} edges - [{from, to}]
     * @returns {Object} {layers, segments, dummyNodes} where segments only
     *                   connect adjacent layers
     */
    _insertDummyNodes(layers, edges) {
        const layerOf = new Map();
        layers.forEach((layer, i) => layer.forEach(n => layerOf.set(n, i)));

        const result = layers.map(l => l.slice());
        const segments = [];
        const dummyNodes = new Set();
        let dummyId = 0;

        edges.forEach(({ from, to }) => {
            const span = layerOf.get(to) - layerOf.get(from);
            if (span <= 0) return; // back-edge — not part of the layered order
            let prev = from;
            for (let l = layerOf.get(from) + 1; l < layerOf.get(to); l++) {
                const dummy = `__virtual_${dummyId++}`;
                dummyNodes.add(dummy);
                result[l].push(dummy);
                segments.push({ from: prev, to: dummy });
                prev = dummy;
            }
            segments.push({ from: prev, to });
        });

        return { layers: result, segments, dummyNodes };
    }

    /**
     * Transpose refinement: repeatedly swap adjacent nodes within a layer when
     * doing so reduces crossings with the neighbouring layers. Cheap follow-up
     * to the barycentric passes that typically removes a further 20-30%.
     * @param {Array} layers - Layer arrays (modified in place)
     * @param {Array} segments - Adjacent-layer edges [{from, to}]
     */
    _transposeLayers(layers, segments) {
        const upNbrs = new Map();
        const downNbrs = new Map();
        layers.forEach(layer =>
            layer.forEach(n => {
                upNbrs.set(n, []);
                downNbrs.set(n, []);
            })
        );
        segments.forEach(({ from, to }) => {
            downNbrs.get(from)?.push(to);
            upNbrs.get(to)?.push(from);
        });

        const pos = new Map();
        layers.forEach(layer => layer.forEach((n, i) => pos.set(n, i)));

        // Crossings among edges of v (left) and w (right) into one fixed layer
        const crossings = (v, w, nbrs) => {
            let count = 0;
            for (const a of nbrs.get(v) || []) {
                for (const b of nbrs.get(w) || []) {
                    if (pos.get(a) > pos.get(b)) count++;
                }
            }
            return count;
        };

        let improved = true;
        for (let guard = 0; improved && guard < 6; guard++) {
            improved = false;
            layers.forEach(layer => {
                for (let i = 0; i < layer.length - 1; i++) {
                    const v = layer[i];
                    const w = layer[i + 1];
                    const current = crossings(v, w, upNbrs) + crossings(v, w, downNbrs);
                    const swapped = crossings(w, v, upNbrs) + crossings(w, v, downNbrs);
                    if (swapped < current) {
                        layer[i] = w;
                        layer[i + 1] = v;
                        pos.set(w, i);
                        pos.set(v, i + 1);
                        improved = true;
                    }
                }
            });
        }
    }

    /**
     * Coordinate assignment with measured node dimensions. Nodes start at
     * packed slots, then median-alignment sweeps pull each node under the
     * median of its neighbours (dummy chains straighten long edges).
     * Layer widths are already bounded by _balanceLayers. Returns a block
     * normalized to origin (0,0).
     * @param {Array} layers - Ordered layer arrays (may contain dummy nodes)
     * @param {Array} segments - Adjacent-layer edges
     * @param {Set} dummyNodes - Ids of dummy nodes
     * @param {Object} tablesData
     * @param {Object} [gaps] - Optional {gapX, gapY} overrides
     * @returns {Object} {positions, width, height}
     */
    _assignHierarchicalCoords(layers, segments, dummyNodes, tablesData, gaps = null) {
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const gapX = gaps?.gapX ?? CONFIG.TABLE.PADDING * multiplier;
        const gapY = gaps?.gapY ?? CONFIG.TABLE.PADDING * 2 * multiplier;
        // Dummy chains only steer alignment (the renderer routes connectors
        // itself), so they get a narrow footprint: a bundle of long edges
        // must not push a balanced layer's tables far apart.
        const dummyWidth = 8;
        const dummyGap = 8;

        const widthOf = n =>
            dummyNodes.has(n) ? dummyWidth : this.getTableDimensions(n, tablesData[n]).width;
        const heightOf = n =>
            dummyNodes.has(n) ? 0 : this.getTableDimensions(n, tablesData[n]).height;
        const minSep = (a, b) =>
            (widthOf(a) + widthOf(b)) / 2 +
            (dummyNodes.has(a) || dummyNodes.has(b) ? dummyGap : gapX);

        // Initial x-centres: pack each layer left-to-right
        const center = new Map();
        layers.forEach(layer => {
            layer.forEach((n, i) => {
                center.set(n, i === 0 ? 0 : center.get(layer[i - 1]) + minSep(layer[i - 1], n));
            });
        });

        const upNbrs = new Map();
        const downNbrs = new Map();
        layers.forEach(layer =>
            layer.forEach(n => {
                upNbrs.set(n, []);
                downNbrs.set(n, []);
            })
        );
        segments.forEach(({ from, to }) => {
            downNbrs.get(from)?.push(to);
            upNbrs.get(to)?.push(from);
        });

        // Tables align to the real table at the far end of each dummy chain, so
        // a bundle of long edges can't drag a table away from its relatives;
        // dummies align to their chain neighbours to keep long edges straight.
        const realEnds = nbrs => {
            const resolved = new Map();
            nbrs.forEach((list, n) => {
                if (dummyNodes.has(n)) {
                    resolved.set(n, list);
                    return;
                }
                resolved.set(
                    n,
                    list.map(nb => {
                        let end = nb;
                        while (dummyNodes.has(end)) end = nbrs.get(end)[0];
                        return end;
                    })
                );
            });
            return resolved;
        };
        const upAlign = realEnds(upNbrs);
        const downAlign = realEnds(downNbrs);

        // Median-alignment sweeps (top-down then bottom-up)
        for (let iter = 0; iter < 3; iter++) {
            for (let l = 1; l < layers.length; l++) {
                this._alignLayerToNeighbors(layers[l], center, upAlign, minSep);
            }
            for (let l = layers.length - 2; l >= 0; l--) {
                this._alignLayerToNeighbors(layers[l], center, downAlign, minSep);
            }
        }

        // Y assignment: one band per layer, as tall as its tallest table
        const positions = {};
        let bandTop = 0;
        layers.forEach(layer => {
            let bandHeight = 0;
            layer.forEach(n => {
                if (dummyNodes.has(n)) return;
                positions[n] = { x: center.get(n) - widthOf(n) / 2, y: bandTop };
                bandHeight = Math.max(bandHeight, heightOf(n));
            });
            bandTop += Math.max(bandHeight, 40) + gapY;
        });

        // Normalize the block to origin (0,0)
        let minX = Infinity;
        let maxX = -Infinity;
        let maxY = 0;
        Object.keys(positions).forEach(n => {
            minX = Math.min(minX, positions[n].x);
            maxX = Math.max(maxX, positions[n].x + widthOf(n));
            maxY = Math.max(maxY, positions[n].y + heightOf(n));
        });
        if (!Number.isFinite(minX)) minX = 0;
        Object.keys(positions).forEach(n => {
            positions[n].x -= minX;
        });

        return { positions, width: Math.max(0, maxX - minX), height: maxY };
    }

    /**
     * Move one layer's nodes toward the median x-centre of their neighbours in
     * the adjacent (already fixed) layer while preserving node order and
     * minimum gaps. The projection is an isotonic regression
     * (pool-adjacent-violators) on gap-adjusted centres, which yields the
     * closest valid arrangement to the desired centres.
     * @param {Array} layer - Node ids in order
     * @param {Map} center - Node id → x-centre (updated in place)
     * @param {Map} nbrs - Node id → neighbour ids whose centres are fixed
     * @param {Function} minSep - (left, right) → minimum centre-to-centre distance
     */
    _alignLayerToNeighbors(layer, center, nbrs, minSep) {
        if (layer.length === 0) return;

        const desired = layer.map(n => {
            const list = nbrs.get(n) || [];
            if (list.length === 0) return center.get(n);
            const xs = list.map(nb => center.get(nb)).sort((a, b) => a - b);
            const mid = Math.floor(xs.length / 2);
            return xs.length % 2 === 1 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
        });

        // Offsets turn "x[i+1] - x[i] >= minSep" into "y[i+1] >= y[i]"
        const offsets = [0];
        for (let i = 1; i < layer.length; i++) {
            offsets[i] = offsets[i - 1] + minSep(layer[i - 1], layer[i]);
        }

        // Pool-adjacent-violators on (desired - offset)
        const pools = [];
        for (let i = 0; i < layer.length; i++) {
            let pool = { sum: desired[i] - offsets[i], count: 1, start: i };
            while (pools.length > 0) {
                const prev = pools[pools.length - 1];
                if (prev.sum / prev.count <= pool.sum / pool.count) break;
                pools.pop();
                pool = {
                    sum: prev.sum + pool.sum,
                    count: prev.count + pool.count,
                    start: prev.start,
                };
            }
            pools.push(pool);
        }

        pools.forEach(pool => {
            const value = pool.sum / pool.count;
            for (let i = pool.start; i < pool.start + pool.count; i++) {
                center.set(layer[i], value + offsets[i]);
            }
        });
    }

    /**
     * Shelf-pack normalized blocks left-to-right, wrapping rows to keep the
     * overall diagram near-square.
     * @param {Array} blocks - [{positions, width, height}]
     * @param {number} originX - Diagram origin offset
     * @param {number} originY - Diagram origin offset
     * @returns {Object} Merged absolute positions
     */
    _packBlocks(blocks, originX, originY) {
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const gap = CONFIG.TABLE.PADDING * 3 * multiplier;

        const totalArea = blocks.reduce((sum, b) => sum + (b.width + gap) * (b.height + gap), 0);
        const targetWidth = Math.max(Math.sqrt(totalArea) * 1.4, ...blocks.map(b => b.width));

        const positions = {};
        let x = 0;
        let y = 0;
        let shelfHeight = 0;
        blocks.forEach(block => {
            if (x > 0 && x + block.width > targetWidth) {
                x = 0;
                y += shelfHeight + gap;
                shelfHeight = 0;
            }
            Object.keys(block.positions).forEach(n => {
                positions[n] = {
                    x: originX + x + block.positions[n].x,
                    y: originY + y + block.positions[n].y,
                };
            });
            x += block.width + gap;
            shelfHeight = Math.max(shelfHeight, block.height);
        });

        return positions;
    }

    /**
     * Assign Sugiyama layers using longest-path from source nodes.
     * Cycles are broken by ignoring back-edges detected via DFS.
     * @param {Array} tableNames
     * @param {Array} edges - [{from, to}]
     * @returns {Array} Array of layers (each layer is an array of table names)
     */
    _assignSugiyamaLayers(tableNames, edges) {
        // Detect back-edges via DFS to break cycles
        const visited = new Set();
        const inStack = new Set();
        const backEdges = new Set();

        const dfs = (node, adjOut) => {
            visited.add(node);
            inStack.add(node);
            for (const nb of adjOut.get(node) || []) {
                if (inStack.has(nb)) {
                    backEdges.add(`${node}→${nb}`);
                } else if (!visited.has(nb)) {
                    dfs(nb, adjOut);
                }
            }
            inStack.delete(node);
        };

        const adjOut = new Map(tableNames.map(n => [n, []]));
        edges.forEach(({ from, to }) => adjOut.get(from)?.push(to));
        tableNames.forEach(n => {
            if (!visited.has(n)) dfs(n, adjOut);
        });

        // Build clean incoming-edge map (skip back-edges)
        const incoming = new Map(tableNames.map(n => [n, []]));
        edges.forEach(({ from, to }) => {
            if (!backEdges.has(`${from}→${to}`)) {
                incoming.get(to)?.push(from);
            }
        });

        // Longest-path layer assignment (memoised DFS from each node)
        const layerOf = new Map();
        const assignLayer = node => {
            if (layerOf.has(node)) return layerOf.get(node);
            const preds = incoming.get(node) || [];
            const l = preds.length === 0 ? 0 : 1 + Math.max(...preds.map(p => assignLayer(p)));
            layerOf.set(node, l);
            return l;
        };
        tableNames.forEach(n => assignLayer(n));

        // Bucket nodes into layer arrays
        const maxL = Math.max(...layerOf.values(), 0);
        const layers = Array.from({ length: maxL + 1 }, () => []);
        tableNames.forEach(n => layers[layerOf.get(n) ?? 0].push(n));
        return layers;
    }

    /**
     * Barycentric crossing-minimisation heuristic (4 passes: 2 top-down + 2 bottom-up).
     * Reorders nodes within each layer in-place.
     * @param {Array} layers - Array of layer arrays (modified in place)
     * @param {Array} edges - [{from, to}]
     */
    _minimizeCrossings(layers, edges) {
        // Pre-build neighbor lists per direction
        const upNbrs = new Map(); // node → [nodes one layer above pointing to it]
        const downNbrs = new Map(); // node → [nodes one layer below it points to]
        layers.forEach(layer =>
            layer.forEach(n => {
                upNbrs.set(n, []);
                downNbrs.set(n, []);
            })
        );
        edges.forEach(({ from, to }) => {
            downNbrs.get(from)?.push(to);
            upNbrs.get(to)?.push(from);
        });

        // Position-within-layer map for barycentre calculation
        const pos = new Map();
        const refreshPos = layer => layer.forEach((n, i) => pos.set(n, i));
        layers.forEach(refreshPos);

        const bary = (n, nbrs) => {
            const list = nbrs.get(n) || [];
            if (list.length === 0) return pos.get(n) ?? 0;
            return list.reduce((s, nb) => s + (pos.get(nb) ?? 0), 0) / list.length;
        };

        for (let pass = 0; pass < 4; pass++) {
            if (pass % 2 === 0) {
                // Top-down: fix layer l-1, sort layer l by barycentre of upNbrs
                for (let l = 1; l < layers.length; l++) {
                    refreshPos(layers[l - 1]);
                    layers[l].sort((a, b) => bary(a, upNbrs) - bary(b, upNbrs));
                    refreshPos(layers[l]);
                }
            } else {
                // Bottom-up: fix layer l+1, sort layer l by barycentre of downNbrs
                for (let l = layers.length - 2; l >= 0; l--) {
                    refreshPos(layers[l + 1]);
                    layers[l].sort((a, b) => bary(a, downNbrs) - bary(b, downNbrs));
                    refreshPos(layers[l]);
                }
            }
        }
    }

    /**
     * Sort group keys so that groups with many cross-group FK relationships end up
     * adjacent in the grid (greedy nearest-neighbour on an edge-weight graph).
     * Returns a reordered copy of Object.keys(groupedTables).
     */
    _sortGroupsByConnectivity(groupedTables, tablesData) {
        const keys = Object.keys(groupedTables);
        if (keys.length <= 2) return keys;

        // Build table → group map
        const tableToGroup = {};
        keys.forEach(gk =>
            groupedTables[gk].forEach(t => {
                tableToGroup[t] = gk;
            })
        );

        // Count FK edges crossing each pair of groups
        const edgeWeights = {};
        keys.forEach(gk => {
            groupedTables[gk].forEach(tName => {
                tableForeignKeys(tablesData?.[tName]).forEach(fk => {
                    const target = tableToGroup[fk.refTable];
                    if (target && target !== gk) {
                        const pairKey = gk < target ? `${gk}|${target}` : `${target}|${gk}`;
                        edgeWeights[pairKey] = (edgeWeights[pairKey] || 0) + 1;
                    }
                });
            });
        });

        // Total connectivity per group
        const totalWeight = {};
        keys.forEach(g => {
            totalWeight[g] = 0;
        });
        Object.keys(edgeWeights).forEach(pk => {
            const [g1, g2] = pk.split('|');
            totalWeight[g1] += edgeWeights[pk];
            totalWeight[g2] += edgeWeights[pk];
        });

        // Greedy ordering: start with the most-connected group, then always
        // add the candidate with highest summed weight to already-placed groups
        const ordered = [];
        const remaining = new Set(keys);
        const start = keys.reduce(
            (best, g) => (totalWeight[g] > totalWeight[best] ? g : best),
            keys[0]
        );
        ordered.push(start);
        remaining.delete(start);

        while (remaining.size > 0) {
            let bestNext = null,
                bestScore = -1;
            for (const candidate of remaining) {
                let score = 0;
                for (const placed of ordered) {
                    const pk =
                        candidate < placed ? `${candidate}|${placed}` : `${placed}|${candidate}`;
                    score += edgeWeights[pk] || 0;
                }
                if (score > bestScore) {
                    bestScore = score;
                    bestNext = candidate;
                }
            }
            ordered.push(bestNext);
            remaining.delete(bestNext);
        }

        return ordered;
    }

    /**
     * Calculate grouped table positions. Each group's tables are laid out with
     * the selected layout algorithm inside its block, then the group blocks
     * are placed relationship-aware: layered (groups as super-nodes) for
     * hierarchical, connectivity-ordered grid otherwise.
     * @param {Array} tableNames - Array of table names
     * @param {Object} tablesData - Table data object
     * @param {Object} groups - Table groups
     * @returns {Object} Map of table names to positions
     */
    calculateGroupedPositions(tableNames, tablesData, groups) {
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const groupSpacing = 130 * multiplier;

        // Organize tables by group
        const groupedTables = {};
        const ungroupedTables = [];

        // A table listed in several groups is laid out only in the first one
        // listed; counting it in every group would pull the group boxes apart.
        tableNames.forEach(tableName => {
            const groupKey = Object.keys(groups).find(key =>
                groups[key].tables?.includes(tableName)
            );
            if (groupKey === undefined) {
                ungroupedTables.push(tableName);
                return;
            }
            if (!groupedTables[groupKey]) {
                groupedTables[groupKey] = [];
            }
            groupedTables[groupKey].push(tableName);
        });

        // Build ordered list of groups sorted by inter-group connectivity (+ ungrouped as final entry)
        const groupEntries = this._sortGroupsByConnectivity(groupedTables, tablesData).map(key => ({
            key,
            tables: groupedTables[key],
        }));
        if (ungroupedTables.length > 0) {
            let ungroupedKey = '_ungrouped';
            while (groupedTables[ungroupedKey]) ungroupedKey += '_';
            groupEntries.push({ key: ungroupedKey, tables: ungroupedTables });
        }

        // Lay out each group internally with the selected layout algorithm;
        // pad block size for the 50px side margins and 80px header + bottom gap
        const blocks = groupEntries.map(entry => {
            const inner = this._layoutGroupBlock(entry.tables, tablesData);
            return {
                key: entry.key,
                tables: entry.tables,
                inner: inner.positions,
                width: inner.width + 100,
                height: inner.height + 110,
            };
        });

        const origins =
            this.layoutType === 'hierarchical'
                ? this._placeGroupBlocksHierarchically(blocks, tablesData, groupSpacing)
                : this._placeGroupBlocksInGrid(blocks, groupSpacing);

        const positions = {};
        const groupOf = {};
        const groupMembers = {};
        blocks.forEach(block => {
            const origin = origins[block.key];
            groupMembers[block.key] = block.tables;
            Object.keys(block.inner).forEach(name => {
                positions[name] = {
                    x: origin.x + 50 + block.inner[name].x,
                    y: origin.y + 80 + block.inner[name].y,
                };
                groupOf[name] = block.key;
            });
        });

        // Resolve any residual within-group overlap (e.g. from dimension-estimate
        // corrections) without letting a member get pushed into another group,
        // then reconcile group boxes so a grown group doesn't overlap its neighbour.
        this.resolveCollisions(positions, tablesData, { groupOf });
        this._resolveGroupBoxOverlaps(positions, tablesData, groupMembers);

        return positions;
    }

    /**
     * Compute a group's padded bounding box from its members' current positions.
     * @param {Array} members - Table names in the group
     * @param {Object} positions - Current table positions
     * @param {Object} tablesData - Table data object
     * @param {number} [padding] - Padding around the tight bounding box
     * @returns {Object} Bounding box {x, y, width, height}
     */
    _computeGroupBox(members, positions, tablesData, padding = 50) {
        if (!members || members.length === 0) {
            return { x: 0, y: 0, width: 0, height: 0 };
        }

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        members.forEach(tableName => {
            const pos = positions[tableName];
            const dim = this.getTableDimensions(tableName, tablesData[tableName]);
            minX = Math.min(minX, pos.x);
            minY = Math.min(minY, pos.y);
            maxX = Math.max(maxX, pos.x + dim.width);
            maxY = Math.max(maxY, pos.y + dim.height);
        });

        return {
            x: minX - padding,
            y: minY - padding,
            width: maxX - minX + padding * 2,
            height: maxY - minY + padding * 2,
        };
    }

    /**
     * Synthetic group key for ungrouped tables that cannot collide with a
     * user-defined group key.
     * @param {Object} groups - Group key → definition (any object keyed by group)
     * @returns {string} Unused key
     */
    ungroupedKey(groups) {
        let key = '_ungrouped';
        while (groups && groups[key]) key += '_';
        return key;
    }

    /**
     * Translate a group's members as one rigid block. The delta is clamped once
     * per group (by the members' minimum x/y) so the group never moves below the
     * 40px canvas margin, but its internal arrangement is preserved.
     * @param {Object} positions - Table positions (modified in place)
     * @param {Array} members - Table names in the group
     * @param {number} dx - Requested x offset
     * @param {number} dy - Requested y offset
     */
    _shiftGroup(positions, members, dx, dy) {
        if (!members || members.length === 0) return;
        const minX = Math.min(...members.map(t => positions[t].x));
        const minY = Math.min(...members.map(t => positions[t].y));
        const moveX = Math.max(dx, 40 - minX);
        const moveY = Math.max(dy, 40 - minY);
        members.forEach(t => {
            positions[t].x += moveX;
            positions[t].y += moveY;
        });
    }

    /**
     * Push whole groups apart (translating every member together) until no two
     * group boxes overlap. Keeps each group's internal arrangement intact —
     * the fix for cross-group overlap is a group-level shift, never a
     * per-table push that would separate a table from its own group.
     * @param {Object} positions - Table positions (modified in place)
     * @param {Object} tablesData - Table data object
     * @param {Object} groupMembers - Group key → array of table names
     * @param {number} [iterations] - Max passes
     */
    _resolveGroupBoxOverlaps(positions, tablesData, groupMembers, iterations = 12) {
        const groupKeys = Object.keys(groupMembers);
        if (groupKeys.length <= 1) return;

        const minGroupGap = 36;

        for (let iter = 0; iter < iterations; iter++) {
            let hasOverlap = false;
            const boxes = {};
            groupKeys.forEach(gk => {
                boxes[gk] = this._computeGroupBox(groupMembers[gk], positions, tablesData);
            });

            for (let i = 0; i < groupKeys.length; i++) {
                for (let j = i + 1; j < groupKeys.length; j++) {
                    const g1 = groupKeys[i];
                    const g2 = groupKeys[j];
                    const b1 = boxes[g1];
                    const b2 = boxes[g2];

                    const overlapX =
                        Math.min(b1.x + b1.width + minGroupGap, b2.x + b2.width + minGroupGap) -
                        Math.max(b1.x - minGroupGap, b2.x - minGroupGap);
                    const overlapY =
                        Math.min(b1.y + b1.height + minGroupGap, b2.y + b2.height + minGroupGap) -
                        Math.max(b1.y - minGroupGap, b2.y - minGroupGap);

                    if (overlapX <= 0 || overlapY <= 0) continue;
                    hasOverlap = true;

                    const c1x = b1.x + b1.width / 2;
                    const c1y = b1.y + b1.height / 2;
                    const c2x = b2.x + b2.width / 2;
                    const c2y = b2.y + b2.height / 2;

                    let shiftX = 0;
                    let shiftY = 0;
                    if (overlapX < overlapY) {
                        shiftX = overlapX / 2 + 2;
                        if (c1x <= c2x) shiftX = -shiftX;
                    } else {
                        shiftY = overlapY / 2 + 2;
                        if (c1y <= c2y) shiftY = -shiftY;
                    }

                    this._shiftGroup(positions, groupMembers[g1], shiftX, shiftY);
                    this._shiftGroup(positions, groupMembers[g2], -shiftX, -shiftY);
                    boxes[g1] = this._computeGroupBox(groupMembers[g1], positions, tablesData);
                    boxes[g2] = this._computeGroupBox(groupMembers[g2], positions, tablesData);
                }
            }

            if (!hasOverlap) break;
        }
    }

    /**
     * Move each ungrouped table out of any group box it overlaps (with the
     * same 36px gap used between group boxes). Groups stay fixed; only the
     * ungrouped table moves, along the axis of least overlap.
     * @param {Object} positions - Table positions (modified in place)
     * @param {Object} tablesData - Table data object
     * @param {Object} groupMembers - Group key → array of table names
     * @param {Array} ungrouped - Names of tables that belong to no group
     * @param {number} [iterations] - Max passes
     */
    _pushUngroupedOutOfGroups(positions, tablesData, groupMembers, ungrouped, iterations = 6) {
        const gap = 36;
        const groupKeys = Object.keys(groupMembers);
        if (groupKeys.length === 0 || ungrouped.length === 0) return;

        for (let iter = 0; iter < iterations; iter++) {
            let moved = false;
            const boxes = groupKeys.map(gk =>
                this._computeGroupBox(groupMembers[gk], positions, tablesData)
            );
            ungrouped.forEach(name => {
                const pos = positions[name];
                const dim = this.getTableDimensions(name, tablesData[name]);
                boxes.forEach(box => {
                    const left = box.x - gap - (pos.x + dim.width);
                    const right = pos.x - (box.x + box.width + gap);
                    const up = box.y - gap - (pos.y + dim.height);
                    const down = pos.y - (box.y + box.height + gap);
                    if (left >= 0 || right >= 0 || up >= 0 || down >= 0) return;
                    // Negative values are penetration depths; pick the shallowest exit
                    const exits = [
                        { d: -left, x: left },
                        { d: -right, x: -right },
                        { d: -up, y: up },
                        { d: -down, y: -down },
                    ].sort((a, b) => a.d - b.d);
                    pos.x = Math.max(40, pos.x + (exits[0].x || 0));
                    pos.y = Math.max(40, pos.y + (exits[0].y || 0));
                    moved = true;
                });
            });
            if (!moved) break;
        }
    }

    /**
     * Lay out one group's tables with the selected layout algorithm and return
     * a block normalized to origin (0,0).
     * @param {Array} tables - Table names in the group
     * @param {Object} tablesData - Table data object
     * @returns {Object} {positions, width, height}
     */
    _layoutGroupBlock(tables, tablesData) {
        if (this.layoutType === 'hierarchical') {
            const blocks = this._hierarchicalComponentBlocks(tables, tablesData);
            blocks.sort((a, b) => b.height - a.height);
            return this._normalizeBlock(this._packBlocks(blocks, 0, 0), tablesData);
        }

        if (this.layoutType === 'circular') {
            // Tighter radius than the whole-diagram circular layout
            const multiplier = SPACING_MULTIPLIERS[this.spacing];
            const radius = Math.max(160, tables.length * 60) * multiplier;
            const positions = {};
            tables.forEach((name, index) => {
                const angle = (index / tables.length) * 2 * Math.PI - Math.PI / 2;
                positions[name] = {
                    x: radius * Math.cos(angle),
                    y: radius * Math.sin(angle),
                };
            });
            return this._normalizeBlock(positions, tablesData);
        }

        return this._normalizeBlock(this.calculateGridLayout(tables, tablesData), tablesData);
    }

    /**
     * Shift positions so the bounding box starts at (0,0) and measure it.
     * @param {Object} positions - Map of table names to positions (modified in place)
     * @param {Object} tablesData - Table data object
     * @returns {Object} {positions, width, height}
     */
    _normalizeBlock(positions, tablesData) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        Object.keys(positions).forEach(name => {
            const dim = this.getTableDimensions(name, tablesData?.[name]);
            minX = Math.min(minX, positions[name].x);
            minY = Math.min(minY, positions[name].y);
            maxX = Math.max(maxX, positions[name].x + dim.width);
            maxY = Math.max(maxY, positions[name].y + dim.height);
        });

        if (!Number.isFinite(minX)) {
            return { positions, width: 0, height: 0 };
        }

        Object.keys(positions).forEach(name => {
            positions[name].x -= minX;
            positions[name].y -= minY;
        });

        return { positions, width: maxX - minX, height: maxY - minY };
    }

    /**
     * Place group blocks in a size-aware grid following the connectivity order.
     * @param {Array} blocks - [{key, width, height}] in placement order
     * @param {number} groupSpacing - Gap between group blocks
     * @returns {Object} Map of group key to block origin {x, y}
     */
    _placeGroupBlocksInGrid(blocks, groupSpacing) {
        // Prefer wider layouts for small group counts to reduce extreme vertical stacking.
        let gridCols;
        if (blocks.length <= 4) {
            gridCols = blocks.length;
        } else if (blocks.length <= 8) {
            gridCols = Math.ceil(blocks.length * 0.66);
        } else {
            gridCols = Math.ceil(Math.sqrt(blocks.length));
        }

        // Compute per-grid-row max height and per-grid-col max width
        const gridRowCount = Math.ceil(blocks.length / gridCols);
        const gridRowMaxH = new Array(gridRowCount).fill(0);
        const gridColMaxW = new Array(gridCols).fill(0);

        blocks.forEach((block, idx) => {
            const gr = Math.floor(idx / gridCols);
            const gc = idx % gridCols;
            gridRowMaxH[gr] = Math.max(gridRowMaxH[gr], block.height);
            gridColMaxW[gc] = Math.max(gridColMaxW[gc], block.width);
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

        const origins = {};
        blocks.forEach((block, idx) => {
            origins[block.key] = {
                x: colX[idx % gridCols],
                y: rowY[Math.floor(idx / gridCols)],
            };
        });
        return origins;
    }

    /**
     * Place group blocks with the Sugiyama pipeline, treating each group as a
     * super-node and deduplicated cross-group FKs as edges. Block dimensions
     * are served through a temporarily primed dimension cache.
     * @param {Array} blocks - [{key, tables, width, height}]
     * @param {Object} tablesData - Table data object
     * @param {number} groupSpacing - Gap between group blocks
     * @returns {Object} Map of group key to block origin {x, y}
     */
    _placeGroupBlocksHierarchically(blocks, tablesData, groupSpacing) {
        const tableToGroup = {};
        blocks.forEach(block =>
            block.tables.forEach(t => {
                tableToGroup[t] = block.key;
            })
        );

        // Inter-group edges follow FK direction, deduplicated
        const seen = new Set();
        const edges = [];
        blocks.forEach(block => {
            block.tables.forEach(tableName => {
                tableForeignKeys(tablesData?.[tableName]).forEach(fk => {
                    const targetGroup = tableToGroup[fk.refTable];
                    const key = `${block.key}→${targetGroup}`;
                    if (targetGroup && targetGroup !== block.key && !seen.has(key)) {
                        seen.add(key);
                        edges.push({ from: block.key, to: targetGroup });
                    }
                });
            });
        });

        const savedDimensions = this.tableDimensions;
        this.tableDimensions = new Map();
        blocks.forEach(block => {
            this.cacheTableDimensions(block.key, { width: block.width, height: block.height });
        });

        try {
            const keys = blocks.map(b => b.key);
            const superBlocks = this._connectedComponents(keys, edges).map(component => {
                const memberSet = new Set(component);
                const componentEdges = edges.filter(
                    e => memberSet.has(e.from) && memberSet.has(e.to)
                );
                return this._layoutHierarchicalComponent(
                    component,
                    componentEdges,
                    {},
                    {
                        gapX: groupSpacing,
                        gapY: groupSpacing,
                    }
                );
            });
            superBlocks.sort((a, b) => b.height - a.height);
            return this._packBlocks(superBlocks, 80, 80);
        } finally {
            this.tableDimensions = savedDimensions;
        }
    }

    /**
     * Detect and resolve collisions between tables.
     * Uses a spatial grid to reduce from O(n²) per iteration to O(n·k)
     * where k is the average number of tables per grid cell neighbourhood.
     * @param {Object} positions - Initial positions
     * @param {Object} tablesData - Table data object
     * @param {Object} [options] - {axis, groupOf}
     * @param {string} [options.axis] - 'x' forces separation to push only
     *   horizontally, preserving Y so hierarchical layer bands stay intact
     * @param {Object} [options.groupOf] - Table name → group key. When set,
     *   only same-group pairs are separated; cross-group overlap is left to
     *   group-level box separation so members never get pushed into a
     *   neighbouring group's territory
     * @param {number} [options.maxPasses=140] - Cap on separation passes; a
     *   partial resolve is fine mid-optimization when a final full pass follows
     * @returns {Object} Adjusted positions
     */
    resolveCollisions(positions, tablesData, options = {}) {
        const tableNames = Object.keys(positions);
        if (tableNames.length <= 1) return positions;

        const { axis = null, groupOf = null, maxPasses = 140 } = options;

        const maxIterations = maxPasses;
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const padding = CONFIG.TABLE.PADDING * multiplier;

        // Pre-compute per-table data once (dimensions don't change during
        // collision resolution). Index-based arrays keep the hot loop free of
        // object-key lookups and per-pair allocations.
        const n = tableNames.length;
        const dims = tableNames.map(name => this.getTableDimensions(name, tablesData[name]));
        const pos = tableNames.map(name => positions[name]);
        const groups = groupOf ? tableNames.map(name => groupOf[name]) : null;
        // Rank in lexicographic order so each pair is still visited once, from
        // the lexicographically smaller table, regardless of key order.
        const rank = new Array(n);
        tableNames
            .map((name, i) => i)
            .sort((i, j) => (tableNames[i] < tableNames[j] ? -1 : 1))
            .forEach((i, r) => {
                rank[i] = r;
            });
        let maxDim = 0;
        dims.forEach(d => {
            maxDim = Math.max(maxDim, d.width, d.height);
        });
        // Cell size must be >= maxDim + padding so colliding pairs are always in
        // adjacent cells (3×3 neighbourhood is sufficient to find all candidates)
        const cellSize = maxDim + padding + 20;
        const CELL_STRIDE = 65536; // numeric cell key = col * stride + row

        for (let iteration = 0; iteration < maxIterations; iteration++) {
            let hasCollision = false;

            // Rebuild grid each iteration because positions change
            const grid = new Map();
            for (let i = 0; i < n; i++) {
                const key =
                    Math.floor((pos[i].x + dims[i].width / 2) / cellSize) * CELL_STRIDE +
                    Math.floor((pos[i].y + dims[i].height / 2) / cellSize);
                const cell = grid.get(key);
                if (cell) cell.push(i);
                else grid.set(key, [i]);
            }

            for (let i = 0; i < n; i++) {
                const pos1 = pos[i];
                const dim1 = dims[i];
                const baseKey =
                    Math.floor((pos1.x + dim1.width / 2) / cellSize) * CELL_STRIDE +
                    Math.floor((pos1.y + dim1.height / 2) / cellSize);

                for (let dc = -1; dc <= 1; dc++) {
                    for (let dr = -1; dr <= 1; dr++) {
                        const cell = grid.get(baseKey + dc * CELL_STRIDE + dr);
                        if (!cell) continue;
                        for (let k = 0; k < cell.length; k++) {
                            const j = cell[k];
                            if (rank[j] <= rank[i]) continue; // each pair once (lexicographic order)
                            if (groups && groups[i] !== groups[j]) continue;
                            const pos2 = pos[j];
                            const dim2 = dims[j];
                            // Inline checkCollision (padded rectangle overlap)
                            if (
                                pos1.x + dim1.width + padding <= pos2.x ||
                                pos2.x + dim2.width + padding <= pos1.x ||
                                pos1.y + dim1.height + padding <= pos2.y ||
                                pos2.y + dim2.height + padding <= pos1.y
                            )
                                continue;
                            hasCollision = true;
                            this.separateTables(
                                tableNames[i],
                                tableNames[j],
                                pos1,
                                dim1,
                                pos2,
                                dim2,
                                pos1,
                                pos2,
                                axis
                            );
                        }
                    }
                }
            }

            if (!hasCollision) break;
        }

        return positions;
    }

    /**
     * Push hierarchical layers down so taller-than-estimated tables no longer
     * overlap the layer below. Tables sharing a y form a band; each band moves
     * as a unit by the largest overlap with the bands above, so x positions
     * and layer alignment are preserved.
     * @param {Object} positions - Positions, adjusted in place
     * @param {Object} tablesData - Table data object
     * @returns {Object} Adjusted positions
     */
    pushLayersDown(positions, tablesData) {
        const padding = CONFIG.TABLE.PADDING * SPACING_MULTIPLIERS[this.spacing];
        const dims = {};
        const bands = new Map();
        Object.keys(positions).forEach(name => {
            dims[name] = this.getTableDimensions(name, tablesData[name]);
            const y = positions[name].y;
            if (!bands.has(y)) bands.set(y, []);
            bands.get(y).push(name);
        });

        const placed = [];
        [...bands.keys()]
            .sort((a, b) => a - b)
            .forEach(y => {
                const names = bands.get(y);
                let shift = 0;
                names.forEach(name => {
                    const { x } = positions[name];
                    placed.forEach(other => {
                        const o = positions[other];
                        if (
                            x < o.x + dims[other].width + padding &&
                            o.x < x + dims[name].width + padding
                        ) {
                            shift = Math.max(shift, o.y + dims[other].height + padding - y);
                        }
                    });
                });
                names.forEach(name => {
                    positions[name].y += shift;
                    placed.push(name);
                });
            });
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
     * Place only the tables that have no position yet, leaving every existing
     * table where it is. A new table goes next to its group's tables, else next to
     * a table it shares an FK with, else below everything already placed; the
     * first free spot (clear of placed tables and of other groups' boxes) wins.
     * @param {Object} positions - Existing positions (not modified)
     * @param {Array} newNames - Tables to place
     * @param {Object} tablesData - Table data object (all tables)
     * @param {Object} [groups] - Group definitions
     * @returns {Object} Map of the new table names to positions
     */
    placeNewTables(positions, newNames, tablesData, groups = null) {
        const placed = { ...positions };
        const added = {};
        const step = CONFIG.TABLE.PADDING * SPACING_MULTIPLIERS[this.spacing];
        const edges = this._extractFkEdges(Object.keys(tablesData), tablesData);
        const rectOf = name => ({
            ...placed[name],
            ...this.getTableDimensions(name, tablesData[name]),
        });
        const boundsOf = names => {
            const rects = names.map(rectOf);
            const x = Math.min(...rects.map(r => r.x));
            const y = Math.min(...rects.map(r => r.y));
            return {
                x,
                y,
                width: Math.max(...rects.map(r => r.x + r.width)) - x,
                height: Math.max(...rects.map(r => r.y + r.height)) - y,
            };
        };

        newNames.forEach(name => {
            const dim = this.getTableDimensions(name, tablesData[name]);
            const linked = edges
                .filter(e => e.from === name || e.to === name)
                .map(e => (e.from === name ? e.to : e.from))
                .filter(n => placed[n]);
            const mates = [];
            Object.values(groups || {}).forEach(group => {
                const members = group.tables || [];
                if (members.includes(name)) mates.push(...members.filter(n => placed[n]));
            });
            const allPlaced = Object.keys(placed);

            let anchor;
            let belowFirst = false;
            if (mates.length > 0) anchor = boundsOf(mates);
            else if (linked.length > 0) anchor = rectOf(linked[0]);
            else if (allPlaced.length > 0) {
                anchor = boundsOf(allPlaced);
                belowFirst = true;
            }

            const obstacles = allPlaced.map(rectOf);
            Object.values(groups || {}).forEach(group => {
                const members = (group.tables || []).filter(n => placed[n]);
                if (members.length === 0 || (group.tables || []).includes(name)) return;
                obstacles.push(boundsOf(members));
            });
            const collides = pos => obstacles.some(o => this.checkCollision(pos, dim, o, o));

            let spot = anchor ? null : { x: 0, y: 0 };
            for (let ring = 0; anchor && !spot && ring < 100; ring++) {
                const gap = step * (ring + 1);
                const right = { x: anchor.x + anchor.width + gap, y: anchor.y };
                const below = { x: anchor.x, y: anchor.y + anchor.height + gap };
                const left = { x: anchor.x - dim.width - gap, y: anchor.y };
                const above = { x: anchor.x, y: anchor.y - dim.height - gap };
                const order = belowFirst
                    ? [below, right, left, above]
                    : [right, below, left, above];
                spot = order.find(pos => !collides(pos)) || null;
            }
            if (!spot) {
                const all = boundsOf(allPlaced);
                spot = { x: all.x, y: all.y + all.height + step };
            }

            placed[name] = spot;
            added[name] = spot;
        });
        return added;
    }

    /**
     * Separate two colliding tables
     * @param {Object} pos1 - Position of table 1
     * @param {Object} dim1 - Dimensions of table 1
     * @param {Object} pos2 - Position of table 2
     * @param {Object} dim2 - Dimensions of table 2
     * @param {Object} out1 - Output position for table 1
     * @param {Object} out2 - Output position for table 2
     * @param {string} [axis] - 'x' forces the push onto the X axis regardless
     *   of which axis has the smaller deficit, so vertical layer bands (or
     *   group rows) are never disturbed
     */
    separateTables(tableName1, tableName2, pos1, dim1, pos2, dim2, out1, out2, axis = null) {
        const multiplier = SPACING_MULTIPLIERS[this.spacing];
        const G = CONFIG.TABLE.PADDING * multiplier;

        const cx1 = pos1.x + dim1.width / 2;
        const cy1 = pos1.y + dim1.height / 2;
        const cx2 = pos2.x + dim2.width / 2;
        const cy2 = pos2.y + dim2.height / 2;

        // Compute actual edge gap on each axis (negative = physically overlapping)
        const gapX = cx1 <= cx2 ? pos2.x - (pos1.x + dim1.width) : pos1.x - (pos2.x + dim2.width);

        const gapY = cy1 <= cy2 ? pos2.y - (pos1.y + dim1.height) : pos1.y - (pos2.y + dim2.height);

        // How much more space is needed to satisfy minimum gap G
        const deficitX = G - gapX;
        const deficitY = G - gapY;

        if (deficitX <= 0 || deficitY <= 0) return;

        // Push along the axis with the smaller deficit (least-cost push),
        // unless a fixed axis was requested to preserve layer/row structure
        const pushX = axis === 'x' ? true : axis === 'y' ? false : deficitX <= deficitY;
        if (pushX) {
            const push = deficitX / 2 + 1;
            if (cx1 <= cx2) {
                out1.x -= push;
                out2.x += push;
            } else {
                out1.x += push;
                out2.x -= push;
            }
        } else {
            const push = deficitY / 2 + 1;
            if (cy1 <= cy2) {
                out1.y -= push;
                out2.y += push;
            } else {
                out1.y += push;
                out2.y -= push;
            }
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
            height: maxY - minY + padding * 2,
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
        // Hierarchical layouts encode FK direction as top-down layer depth —
        // optimizing must never move a table to a different Y band, so Y is
        // locked and only X (within-layer position) is force-adjusted.
        const lockY = this.isLayeredLayout();
        const collisionOptions = lockY ? { axis: 'x' } : {};
        const maxIterations = 60;
        // Stop once no table moves more than this in an iteration, rather
        // than always running a fixed count — a layout that's already good
        // settles (and stops) in a couple of passes instead of being forced
        // through the full run, while a bad one keeps iterating until fixed.
        const equilibriumStep = 0.4;
        const learningRate = 0.18;
        const springBack = 0.08;
        const maxStep = 14;

        // Pre-compute dims for the whole force pass
        const fdDims = {};
        tableNames.forEach(name => {
            fdDims[name] = this.getTableDimensions(name, tablesData[name]);
        });

        // Only apply repulsion between tables closer than this threshold.
        // Beyond this distance repulsion is negligible and skipping saves O(n²) → O(n·k).
        const repulsionCutoff = 700;
        const repulsionCutoffSq = repulsionCutoff * repulsionCutoff;
        // Cell size = cutoff so 3×3 neighbourhood covers all pairs within threshold
        const repCellSize = repulsionCutoff;

        for (let iter = 0; iter < maxIterations; iter++) {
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

                    const dim1 = fdDims[rel.from];
                    const dim2 = fdDims[rel.to];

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

            // Build spatial grid for repulsive force candidates
            const repGrid = new Map();
            tableNames.forEach(name => {
                const pos = positions[name];
                const dim = fdDims[name];
                const col = Math.floor((pos.x + dim.width / 2) / repCellSize);
                const row = Math.floor((pos.y + dim.height / 2) / repCellSize);
                const key = `${col},${row}`;
                if (!repGrid.has(key)) repGrid.set(key, []);
                repGrid.get(key).push(name);
            });

            // Calculate repulsive forces — only within repulsionCutoff
            for (const table1 of tableNames) {
                const pos1 = positions[table1];
                const dim1 = fdDims[table1];
                const col = Math.floor((pos1.x + dim1.width / 2) / repCellSize);
                const row = Math.floor((pos1.y + dim1.height / 2) / repCellSize);

                for (let dc = -1; dc <= 1; dc++) {
                    for (let dr = -1; dr <= 1; dr++) {
                        const cell = repGrid.get(`${col + dc},${row + dr}`);
                        if (!cell) continue;
                        for (const table2 of cell) {
                            if (table2 <= table1) continue; // each pair once

                            const pos2 = positions[table2];
                            const dim2 = fdDims[table2];

                            const center1x = pos1.x + dim1.width / 2;
                            const center1y = pos1.y + dim1.height / 2;
                            const center2x = pos2.x + dim2.width / 2;
                            const center2y = pos2.y + dim2.height / 2;

                            const dx = center2x - center1x;
                            const dy = center2y - center1y;
                            const distSq = dx * dx + dy * dy;
                            if (distSq > repulsionCutoffSq) continue;
                            const dist = Math.sqrt(distSq) || 1;

                            const force = 10000 / distSq;
                            forces[table1].x -= (dx / dist) * force;
                            forces[table1].y -= (dy / dist) * force;
                            forces[table2].x += (dx / dist) * force;
                            forces[table2].y += (dy / dist) * force;
                        }
                    }
                }
            }

            // Apply forces
            let maxMove = 0;
            tableNames.forEach(tableName => {
                // Keep optimization stable by pulling towards original position.
                const springX = (original[tableName].x - positions[tableName].x) * springBack;
                const stepX = Math.max(
                    -maxStep,
                    Math.min(maxStep, forces[tableName].x * learningRate + springX)
                );
                positions[tableName].x += stepX;
                positions[tableName].x = Math.max(50, positions[tableName].x);
                maxMove = Math.max(maxMove, Math.abs(stepX));

                if (lockY) return;

                const springY = (original[tableName].y - positions[tableName].y) * springBack;
                const stepY = Math.max(
                    -maxStep,
                    Math.min(maxStep, forces[tableName].y * learningRate + springY)
                );
                positions[tableName].y += stepY;
                positions[tableName].y = Math.max(50, positions[tableName].y);
                maxMove = Math.max(maxMove, Math.abs(stepY));
            });

            // Resolve collisions each iteration to prevent accumulation of overlaps.
            // Only a few passes here — the next iteration continues from where this
            // one stopped, and the full resolve after the loop guarantees no overlaps.
            this.resolveCollisions(positions, tablesData, { ...collisionOptions, maxPasses: 6 });

            if (maxMove < equilibriumStep) break;
        }

        this.resolveCollisions(positions, tablesData, collisionOptions);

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
                if (!groupByTable[tableName]) groupByTable[tableName] = groupKey;
            });
        });

        // Ungrouped tables share one collision key but are not a group box:
        // they may be scattered (e.g. pushed out of groups by refit), and one
        // bounding box around them would cover the groups between them.
        const ungroupedKey = this.ungroupedKey(groups);
        const ungrouped = [];
        Object.keys(optimized).forEach(tableName => {
            if (!groupByTable[tableName]) {
                groupByTable[tableName] = ungroupedKey;
                ungrouped.push(tableName);
            }
        });

        const groupMembers = {};
        Object.keys(groupByTable).forEach(tableName => {
            const groupKey = groupByTable[tableName];
            if (groupKey === ungroupedKey) return;
            if (!groupMembers[groupKey]) {
                groupMembers[groupKey] = [];
            }
            groupMembers[groupKey].push(tableName);
        });

        const makeGroupBox = groupKey =>
            this._computeGroupBox(groupMembers[groupKey] || [], optimized, tablesData);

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
            const fromGroup = groupByTable[rel.from] || ungroupedKey;
            const toGroup = groupByTable[rel.to] || ungroupedKey;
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

                this._shiftGroup(optimized, groupMembers[groupKey], fx, fy);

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

                    const overlapX =
                        Math.min(b1.x + b1.width + minGroupGap, b2.x + b2.width + minGroupGap) -
                        Math.max(b1.x - minGroupGap, b2.x - minGroupGap);
                    const overlapY =
                        Math.min(b1.y + b1.height + minGroupGap, b2.y + b2.height + minGroupGap) -
                        Math.max(b1.y - minGroupGap, b2.y - minGroupGap);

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

                    this._shiftGroup(optimized, groupMembers[g1], shiftX, shiftY);
                    this._shiftGroup(optimized, groupMembers[g2], -shiftX, -shiftY);

                    groupBoxes[g1] = makeGroupBox(g1);
                    groupBoxes[g2] = makeGroupBox(g2);
                }
            }
        }

        // Resolve any remaining intra-group overlap without letting a member
        // get pushed into a neighbouring group, then reconcile group boxes in
        // case that growth now overlaps the group we just separated it from.
        this.resolveCollisions(optimized, tablesData, { groupOf: groupByTable });
        this._resolveGroupBoxOverlaps(optimized, tablesData, groupMembers);
        this._pushUngroupedOutOfGroups(optimized, tablesData, groupMembers, ungrouped);
        this.resolveCollisions(optimized, tablesData, { groupOf: groupByTable });
        this._pushUngroupedOutOfGroups(optimized, tablesData, groupMembers, ungrouped);

        return optimized;
    }
}

// Create singleton instance
export const layoutEngine = new LayoutEngine();

/**
 * Line tables up on one edge or centre line of their combined bounding box.
 * @param {Object} rects - Map of table name to {x, y, width, height}
 * @param {'left'|'centre'|'right'|'top'|'middle'|'bottom'} edge - Edge to align to
 *        ('centre' is the vertical centre line, 'middle' the horizontal one)
 * @returns {Object} Map of table name to new {x, y}
 */
export function alignPositions(rects, edge) {
    const list = Object.values(rects);
    const left = Math.min(...list.map(r => r.x));
    const right = Math.max(...list.map(r => r.x + r.width));
    const top = Math.min(...list.map(r => r.y));
    const bottom = Math.max(...list.map(r => r.y + r.height));
    const place = {
        left: r => ({ x: left, y: r.y }),
        centre: r => ({ x: Math.round((left + right - r.width) / 2), y: r.y }),
        right: r => ({ x: right - r.width, y: r.y }),
        top: r => ({ x: r.x, y: top }),
        middle: r => ({ x: r.x, y: Math.round((top + bottom - r.height) / 2) }),
        bottom: r => ({ x: r.x, y: bottom - r.height }),
    }[edge];
    const positions = {};
    Object.entries(rects).forEach(([name, rect]) => {
        positions[name] = place(rect);
    });
    return positions;
}

/**
 * Space tables so the gaps between them are equal along one axis, keeping the
 * first and last table (by position on that axis) where they are.
 * @param {Object} rects - Map of table name to {x, y, width, height}
 * @param {'horizontal'|'vertical'} axis - Axis to distribute along
 * @returns {Object} Map of table name to new {x, y}
 */
export function distributePositions(rects, axis) {
    const [pos, size] = axis === 'horizontal' ? ['x', 'width'] : ['y', 'height'];
    const sorted = Object.entries(rects).sort(([, a], [, b]) => a[pos] - b[pos]);
    const first = sorted[0][1];
    const last = sorted[sorted.length - 1][1];
    const span = last[pos] + last[size] - first[pos];
    const used = sorted.reduce((sum, [, r]) => sum + r[size], 0);
    const gap = sorted.length > 1 ? (span - used) / (sorted.length - 1) : 0;

    const positions = {};
    let next = first[pos];
    sorted.forEach(([name, rect]) => {
        positions[name] = { x: rect.x, y: rect.y, [pos]: Math.round(next) };
        next += rect[size] + gap;
    });
    return positions;
}

/**
 * Tables whose rect overlaps a (rubber-band) box; touching it is enough.
 * @param {Object} rects - Map of table name to {x, y, width, height}
 * @param {Object} box - Box {x, y, width, height}, in the same coordinates
 * @returns {string[]} Names of the tables inside or crossing the box
 */
export function tablesInBox(rects, box) {
    return Object.keys(rects).filter(name => rectanglesOverlap(rects[name], box));
}
