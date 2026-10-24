// ELK layered layout (#37): maps tables/groups/FKs to an ELK graph and ELK's
// result back to table positions. The ELK library itself is loaded lazily by
// layout-worker.js; everything here is pure so it can be unit tested.

import { SPACING_MULTIPLIERS } from './config.js?v=20261006-4';
import { tableForeignKeys } from './utils.js?v=20261024-175-2';

const TABLE_PREFIX = 't:';
const GROUP_PREFIX = 'g:';

/**
 * Evaluate the vendored elk.bundled.js source and return its ELK constructor.
 * The bundle is UMD, not an ES module: passing `module`/`exports` makes it take
 * its CommonJS branch instead of writing a global, and a defined `document`
 * stops its embedded GWT worker from claiming `self.onmessage` when evaluated
 * inside a Web Worker, so ELK runs in the current thread (no nested worker).
 * @param {string} source - Contents of elk.bundled.js
 * @returns {Function} ELK constructor
 */
export function loadElkFromSource(source) {
    const module = { exports: {} };
    new Function('module', 'exports', 'document', source)(module, module.exports, {});
    return module.exports;
}

/**
 * Build an ELK graph: tables become nodes sized like the built-in engine
 * sizes them, groups become compound nodes containing their tables, and each
 * FK (single-column or composite) becomes one edge, FK owner → referenced
 * table, so owners sit above the tables they reference as in Hierarchical.
 * @param {Array} tableNames - Table names to lay out
 * @param {Object} tablesData - Table data keyed by name
 * @param {Object} groups - Group definitions keyed by group key (optional)
 * @param {Object} engine - LayoutEngine providing getTableDimensions and spacing
 * @returns {Object} ELK graph (root node)
 */
export function buildElkGraph(tableNames, tablesData, groups, engine) {
    const multiplier = SPACING_MULTIPLIERS[engine.spacing] || 1;
    const nameSet = new Set(tableNames);
    const root = {
        id: 'root',
        layoutOptions: {
            'elk.algorithm': 'org.eclipse.elk.layered',
            'elk.direction': 'DOWN',
            'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
            'elk.padding': '[top=80,left=80,bottom=80,right=80]',
            'elk.spacing.nodeNode': String(60 * multiplier),
            'elk.layered.spacing.nodeNodeBetweenLayers': String(90 * multiplier),
            'elk.spacing.componentComponent': String(80 * multiplier),
        },
        children: [],
        edges: [],
    };

    // Group boxes are drawn 55px around their members plus a 38px title above,
    // so the compound node's padding reserves that space (and a little more).
    const groupNodes = {};
    const groupKeys = groups ? Object.keys(groups) : [];
    tableNames.forEach(name => {
        const dim = engine.getTableDimensions(name, tablesData?.[name]);
        const node = { id: TABLE_PREFIX + name, width: dim.width, height: dim.height };
        // A table listed in several groups belongs to the first one (as in the engine)
        const groupKey = groupKeys.find(key => groups[key]?.tables?.includes(name));
        if (groupKey === undefined) {
            root.children.push(node);
            return;
        }
        if (!groupNodes[groupKey]) {
            groupNodes[groupKey] = {
                id: GROUP_PREFIX + groupKey,
                layoutOptions: { 'elk.padding': '[top=100,left=60,bottom=60,right=60]' },
                children: [],
            };
            root.children.push(groupNodes[groupKey]);
        }
        groupNodes[groupKey].children.push(node);
    });

    tableNames.forEach(name => {
        tableForeignKeys(tablesData?.[name]).forEach(fk => {
            if (!nameSet.has(fk.refTable) || fk.refTable === name) return;
            root.edges.push({
                id: `e${root.edges.length}`,
                sources: [TABLE_PREFIX + name],
                targets: [TABLE_PREFIX + fk.refTable],
            });
        });
    });

    return root;
}

/**
 * Convert a laid-out ELK graph to absolute table positions. ELK child
 * coordinates are relative to their parent, so offsets accumulate down the tree.
 * @param {Object} graph - ELK graph returned by elk.layout()
 * @returns {Object} Map of table name → {x, y}
 */
export function elkGraphToPositions(graph) {
    const positions = {};
    const visit = (node, offsetX, offsetY) => {
        (node.children || []).forEach(child => {
            const x = offsetX + (child.x || 0);
            const y = offsetY + (child.y || 0);
            if (child.id.startsWith(TABLE_PREFIX)) {
                positions[child.id.slice(TABLE_PREFIX.length)] = { x, y };
            } else {
                visit(child, x, y);
            }
        });
    };
    visit(graph, 0, 0);
    return positions;
}
