// Performance-smoke + correctness tests against synthetic schemas (see issue #24).
// Sizes mirror the issue's 10/50/150-table fixtures.

import { LayoutEngine } from '../js/layout-engine.js';
import { DiagramRenderer } from '../js/diagram-renderer.js';
import { generateSyntheticSchema } from './fixtures/synthetic-schema.js';

// Build an NxN grid graph (4-connected) for A* scalability checks. The shortest
// path from corner to corner is always (n-1)+(n-1) Manhattan steps.
function buildGridGraph(n) {
    const nodes = {};
    const edges = {};
    const id = (x, y) => `${x},${y}`;

    for (let x = 0; x < n; x++) {
        for (let y = 0; y < n; y++) {
            nodes[id(x, y)] = { x, y };
            edges[id(x, y)] = [];
        }
    }

    const addEdge = (a, b) => {
        edges[a].push({ to: b, cost: 1 });
        edges[b].push({ to: a, cost: 1 });
    };

    for (let x = 0; x < n; x++) {
        for (let y = 0; y < n; y++) {
            if (x + 1 < n) addEdge(id(x, y), id(x + 1, y));
            if (y + 1 < n) addEdge(id(x, y), id(x, y + 1));
        }
    }

    return { nodes, edges };
}

// Collision-free correctness is already proven by layout-engine.test.js's dedicated
// resolveCollisions tests; this suite only checks that layout stays fast and complete
// as the synthetic schema grows, so it doesn't repeat an O(n^2) pairwise check here.
describe.each([10, 50, 150])('synthetic schema (%i tables)', tableCount => {
    test('layout completes quickly and places every table', () => {
        const { tableNames, tablesData } = generateSyntheticSchema(tableCount);
        const engine = new LayoutEngine();
        engine.setLayoutType('hierarchical');

        const start = Date.now();
        const positions = engine.calculatePositions(tableNames, tablesData, {});
        const elapsed = Date.now() - start;

        expect(Object.keys(positions).sort()).toEqual(tableNames.slice().sort());
        expect(elapsed).toBeLessThan(500);
    });
});

// Obstacle-aware routing is only perf-tested at the 10-table scale here: its
// per-edge waypoint/visibility-graph construction is still O(obstacles^2) and
// does not scale to 50/150 obstacles (tracked separately by issue #3) — running
// it at that size would make this suite itself slow/flaky rather than guard anything.
describe('obstacle-aware routing (10-table fixture)', () => {
    test('every relationship gets an obstacle-clear route', () => {
        const { tableNames, tablesData, relationships } = generateSyntheticSchema(10);
        const engine = new LayoutEngine();
        engine.setLayoutType('hierarchical');
        const positions = engine.calculatePositions(tableNames, tablesData, {});

        const obstacles = tableNames.map(name => {
            const dim = engine.getTableDimensions(name, tablesData[name]);
            const pos = positions[name];
            return { x1: pos.x, y1: pos.y, x2: pos.x + dim.width, y2: pos.y + dim.height };
        });

        const renderer = new DiagramRenderer();
        const start = Date.now();

        relationships.forEach(rel => {
            const fromDim = engine.getTableDimensions(rel.from, tablesData[rel.from]);
            const toDim = engine.getTableDimensions(rel.to, tablesData[rel.to]);
            const from = { x: positions[rel.from].x + fromDim.width, y: positions[rel.from].y + fromDim.height / 2 };
            const to = { x: positions[rel.to].x, y: positions[rel.to].y + toDim.height / 2 };

            const route = renderer.findObstacleAwareOrthogonalRoute(from, to, obstacles, []);
            expect(renderer.isPathClear(route, obstacles)).toBe(true);
        });

        expect(Date.now() - start).toBeLessThan(300);
    });
});

describe.each([16, 64, 169])('A* shortestPath on a grid graph with %i nodes', nodeCount => {
    test('finds the optimal corner-to-corner route within a fast time budget', () => {
        const n = Math.round(Math.sqrt(nodeCount));
        const graph = buildGridGraph(n);
        const renderer = new DiagramRenderer();

        const start = Date.now();
        const result = renderer.shortestPath(graph, '0,0', `${n - 1},${n - 1}`);
        const elapsed = Date.now() - start;

        expect(result).not.toBeNull();
        expect(result.cost).toBe((n - 1) * 2);
        expect(elapsed).toBeLessThan(100);
    });
});
