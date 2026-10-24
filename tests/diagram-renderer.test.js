// Test Suite for Diagram Renderer (routing/pathfinding internals)

import { DiagramRenderer, MinHeap, edgeKey } from '../js/diagram-renderer.js';
import { layoutEngine } from '../js/layout-engine.js';

describe('MinHeap', () => {
    test('pop returns items in ascending f order', () => {
        const heap = new MinHeap();
        [
            { id: 'a', f: 5 },
            { id: 'b', f: 1 },
            { id: 'c', f: 3 },
            { id: 'd', f: 4 },
            { id: 'e', f: 2 },
        ].forEach(item => heap.push(item));

        const order = [];
        while (heap.size > 0) {
            order.push(heap.pop().id);
        }

        expect(order).toEqual(['b', 'e', 'c', 'd', 'a']);
    });

    test('size reflects the number of pending items', () => {
        const heap = new MinHeap();
        expect(heap.size).toBe(0);
        heap.push({ id: 'a', f: 1 });
        heap.push({ id: 'b', f: 2 });
        expect(heap.size).toBe(2);
        heap.pop();
        expect(heap.size).toBe(1);
    });

    test('handles duplicate f-scores without losing items', () => {
        const heap = new MinHeap();
        heap.push({ id: 'a', f: 1 });
        heap.push({ id: 'b', f: 1 });
        heap.push({ id: 'c', f: 1 });

        const popped = [heap.pop().id, heap.pop().id, heap.pop().id];
        expect(popped.sort()).toEqual(['a', 'b', 'c']);
    });
});

describe('DiagramRenderer', () => {
    let renderer;

    beforeEach(() => {
        renderer = new DiagramRenderer();
    });

    describe('createSVGLayer', () => {
        test('connector SVG does not clip connectors beyond the 5000x3000 canvas (#75)', () => {
            renderer.createSVGLayer();
            expect(renderer.svgLayer.style.overflow).toBe('visible');
        });
    });

    describe('shortestPath (A*)', () => {
        test('finds the known-shortest route on a small hand-built graph', () => {
            // start -- 1 -- mid -- 1 -- end   (direct path, cost 2)
            // start -- 5 -- end               (longer direct edge, cost 5)
            const graph = {
                nodes: {
                    start: { x: 0, y: 0 },
                    mid: { x: 1, y: 0 },
                    end: { x: 2, y: 0 },
                },
                edges: {
                    start: [
                        { to: 'mid', cost: 1 },
                        { to: 'end', cost: 5 },
                    ],
                    mid: [
                        { to: 'start', cost: 1 },
                        { to: 'end', cost: 1 },
                    ],
                    end: [
                        { to: 'mid', cost: 1 },
                        { to: 'start', cost: 5 },
                    ],
                },
            };

            const result = renderer.shortestPath(graph, 'start', 'end');

            expect(result).not.toBeNull();
            expect(result.route).toEqual(['start', 'mid', 'end']);
            expect(result.cost).toBe(2);
        });

        test('returns null when the end node is disconnected from the start', () => {
            const graph = {
                nodes: {
                    start: { x: 0, y: 0 },
                    isolated: { x: 5, y: 5 },
                    end: { x: 10, y: 10 },
                },
                edges: {
                    start: [{ to: 'isolated', cost: 1 }],
                    isolated: [{ to: 'start', cost: 1 }],
                    end: [],
                },
            };

            expect(renderer.shortestPath(graph, 'start', 'end')).toBeNull();
        });

        test('returns null when the end node does not exist in the graph', () => {
            const graph = { nodes: { start: { x: 0, y: 0 } }, edges: { start: [] } };
            expect(renderer.shortestPath(graph, 'start', 'missing')).toBeNull();
        });

        test('picks the cheaper of two competing routes', () => {
            const graph = {
                nodes: {
                    start: { x: 0, y: 0 },
                    viaShort: { x: 1, y: 0 },
                    viaLong: { x: 0, y: 1 },
                    end: { x: 2, y: 0 },
                },
                edges: {
                    start: [
                        { to: 'viaShort', cost: 1 },
                        { to: 'viaLong', cost: 1 },
                    ],
                    viaShort: [
                        { to: 'start', cost: 1 },
                        { to: 'end', cost: 1 },
                    ],
                    viaLong: [
                        { to: 'start', cost: 1 },
                        { to: 'end', cost: 10 },
                    ],
                    end: [
                        { to: 'viaShort', cost: 1 },
                        { to: 'viaLong', cost: 10 },
                    ],
                },
            };

            const result = renderer.shortestPath(graph, 'start', 'end');
            expect(result.route).toEqual(['start', 'viaShort', 'end']);
            expect(result.cost).toBe(2);
        });
    });

    describe('isSegmentClear', () => {
        const obstacle = { x1: 10, y1: 10, x2: 20, y2: 20 };

        test('a horizontal segment passing through an obstacle is blocked', () => {
            expect(renderer.isSegmentClear({ x: 0, y: 15 }, { x: 30, y: 15 }, [obstacle])).toBe(
                false
            );
        });

        test('a vertical segment passing through an obstacle is blocked', () => {
            expect(renderer.isSegmentClear({ x: 15, y: 0 }, { x: 15, y: 30 }, [obstacle])).toBe(
                false
            );
        });

        test('a segment that does not intersect the obstacle is clear', () => {
            expect(renderer.isSegmentClear({ x: 0, y: 0 }, { x: 30, y: 0 }, [obstacle])).toBe(true);
        });

        test('a diagonal (non-axis-aligned) segment is never clear', () => {
            expect(renderer.isSegmentClear({ x: 0, y: 0 }, { x: 5, y: 5 }, [])).toBe(false);
        });

        test('a segment running exactly along the obstacle edge is clear (no overlap interior)', () => {
            expect(renderer.isSegmentClear({ x: 10, y: 0 }, { x: 10, y: 30 }, [obstacle])).toBe(
                true
            );
        });
    });

    describe('normalizeOrthogonalPoints', () => {
        test('collapses consecutive duplicate points', () => {
            const points = [
                { x: 0, y: 0 },
                { x: 0, y: 0 },
                { x: 10, y: 0 },
            ];
            expect(renderer.normalizeOrthogonalPoints(points)).toEqual([
                { x: 0, y: 0 },
                { x: 10, y: 0 },
            ]);
        });

        test('collapses collinear middle points on a straight horizontal run', () => {
            const points = [
                { x: 0, y: 0 },
                { x: 5, y: 0 },
                { x: 10, y: 0 },
            ];
            expect(renderer.normalizeOrthogonalPoints(points)).toEqual([
                { x: 0, y: 0 },
                { x: 10, y: 0 },
            ]);
        });

        test('collapses collinear middle points on a straight vertical run', () => {
            const points = [
                { x: 0, y: 0 },
                { x: 0, y: 5 },
                { x: 0, y: 10 },
            ];
            expect(renderer.normalizeOrthogonalPoints(points)).toEqual([
                { x: 0, y: 0 },
                { x: 0, y: 10 },
            ]);
        });

        test('preserves a genuine bend', () => {
            const points = [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
                { x: 10, y: 10 },
            ];
            expect(renderer.normalizeOrthogonalPoints(points)).toEqual(points);
        });
    });

    describe('extractLineSegments', () => {
        test('parses M/L commands into axis-aligned segments', () => {
            const d = 'M 0 0 L 10 0 L 10 10';
            expect(renderer.extractLineSegments(d)).toEqual([
                { x1: 0, y1: 0, x2: 10, y2: 0 },
                { x1: 10, y1: 0, x2: 10, y2: 10 },
            ]);
        });

        test('skips over Q control points and resumes from the curve end point', () => {
            const d = 'M 0 0 Q 5 5 10 0 L 20 0';
            const segments = renderer.extractLineSegments(d);
            expect(segments).toEqual([{ x1: 10, y1: 0, x2: 20, y2: 0 }]);
        });

        test('skips over C control points and resumes from the curve end point', () => {
            const d = 'M 0 0 C 1 1, 2 2, 10 0 L 20 0';
            const segments = renderer.extractLineSegments(d);
            expect(segments).toEqual([{ x1: 10, y1: 0, x2: 20, y2: 0 }]);
        });

        test('returns an empty array for empty/missing path data', () => {
            expect(renderer.extractLineSegments('')).toEqual([]);
            expect(renderer.extractLineSegments(null)).toEqual([]);
        });
    });

    describe('isPathClear', () => {
        test('true when every consecutive segment is clear', () => {
            const points = [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
                { x: 10, y: 10 },
            ];
            expect(renderer.isPathClear(points, [])).toBe(true);
        });

        test('false when any segment is blocked', () => {
            const obstacle = { x1: 5, y1: -5, x2: 6, y2: 5 };
            const points = [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
            ];
            expect(renderer.isPathClear(points, [obstacle])).toBe(false);
        });
    });

    describe('_buildRoutingGrid', () => {
        test('returns a degenerate empty grid for no obstacles', () => {
            const grid = renderer._buildRoutingGrid([]);
            expect(grid.cols).toBe(0);
            expect(grid.rows).toBe(0);
            expect(grid.nodes('0,0')).toBeUndefined();
            expect(grid.edges('0,0')).toEqual([]);
        });

        test('excludes lattice nodes inside an obstacle but covers the space around it', () => {
            const obstacle = { x1: 0, y1: 0, x2: 56, y2: 56 }; // 4x4 cells at the default cell size
            const grid = renderer._buildRoutingGrid([obstacle]);
            const toId = (x, y) => {
                const gx = Math.round((x - grid.minX) / grid.cellSize);
                const gy = Math.round((y - grid.minY) / grid.cellSize);
                return `${gx},${gy}`;
            };

            // A cell centered well inside the obstacle is blocked (no node).
            expect(grid.nodes(toId(28, 28))).toBeUndefined();

            // The grid extends with open nodes beyond the obstacle's bounds.
            expect(grid.nodes(toId(obstacle.x2 + 20, 28))).not.toBeUndefined();
        });

        test('connects adjacent open cells with a cost equal to the cell size', () => {
            const grid = renderer._buildRoutingGrid([{ x1: 1000, y1: 1000, x2: 1010, y2: 1010 }]);
            // gx=0,gy=0 is the grid's own corner — far from the obstacle, always open.
            const neighbor = grid.edges('0,0')[0];
            expect(neighbor).toBeDefined();
            expect(neighbor.cost).toBe(grid.cellSize);
        });
    });

    describe('_routeOnGrid', () => {
        test('routes through the lattice around an obstacle that blocks the direct path', () => {
            const obstacle = { x1: 40, y1: -60, x2: 60, y2: 60 };
            const grid = renderer._buildRoutingGrid([obstacle]);
            const from = { x: 0, y: 0 };
            const to = { x: 100, y: 0 };

            const route = renderer._routeOnGrid(grid, from, to, [obstacle], []);

            expect(route).not.toBeNull();
            expect(route[0]).toEqual(from);
            expect(route[route.length - 1]).toEqual(to);
            expect(renderer.isPathClear(route, [obstacle])).toBe(true);
        });

        test('returns null when the points fall outside the grid entirely', () => {
            const grid = renderer._buildRoutingGrid([{ x1: 0, y1: 0, x2: 20, y2: 20 }]);
            const route = renderer._routeOnGrid(
                grid,
                { x: 100000, y: 100000 },
                { x: 200000, y: 200000 },
                [],
                []
            );
            expect(route).toBeNull();
        });

        test("nudges a second connection between the same points off the first one's lane", () => {
            const obstacle = { x1: 40, y1: -60, x2: 60, y2: 60 };
            const grid = renderer._buildRoutingGrid([obstacle]);
            const from = { x: 0, y: 0 };
            const to = { x: 100, y: 0 };

            const routeA = renderer._routeOnGrid(grid, from, to, [obstacle], []);
            const routeB = renderer._routeOnGrid(grid, from, to, [obstacle], []);

            expect(routeA).not.toBeNull();
            expect(routeB).not.toBeNull();
            // Once routeA's lattice edges are marked used, the lane surcharge
            // should push routeB onto the other (mirror) detour around the
            // obstacle instead of retracing the exact same path.
            expect(JSON.stringify(routeB)).not.toBe(JSON.stringify(routeA));
        });
    });

    describe('_straightenOrthogonalRoute', () => {
        test('collapses a stair-step route into a single L-bend when space is clear', () => {
            const staircase = [
                { x: 0, y: 0 },
                { x: 14, y: 0 },
                { x: 14, y: 14 },
                { x: 28, y: 14 },
                { x: 28, y: 28 },
                { x: 42, y: 28 },
                { x: 42, y: 42 },
                { x: 56, y: 42 },
                { x: 56, y: 56 },
            ];

            const straightened = renderer._straightenOrthogonalRoute(staircase, [], []);

            expect(straightened.length).toBeLessThanOrEqual(3);
            expect(straightened[0]).toEqual({ x: 0, y: 0 });
            expect(straightened[straightened.length - 1]).toEqual({ x: 56, y: 56 });
        });

        test('keeps the detour when the shortcut is blocked by an obstacle', () => {
            // U-shaped route around an obstacle sitting between aligned endpoints.
            const obstacle = { x1: 20, y1: -10, x2: 40, y2: 10 };
            const route = [
                { x: 0, y: 0 },
                { x: 0, y: 30 },
                { x: 60, y: 30 },
                { x: 60, y: 0 },
            ];

            const straightened = renderer._straightenOrthogonalRoute(route, [obstacle], []);

            expect(renderer.isPathClear(straightened, [obstacle])).toBe(true);
            expect(straightened).toEqual(route);
        });

        test('does not shortcut into a soft obstacle the route deliberately avoids', () => {
            // Detour below a heavily-penalized group box sitting directly
            // between two aligned endpoints; the straight shortcut would cut
            // through the box interior.
            const soft = {
                x1: 10,
                y1: -10,
                x2: 90,
                y2: 10,
                boundaryBand: 5,
                borderWeight: 1000,
                interiorWeight: 1000,
            };
            const route = [
                { x: 0, y: 0 },
                { x: 0, y: -50 },
                { x: 100, y: -50 },
                { x: 100, y: 0 },
            ];

            const straightened = renderer._straightenOrthogonalRoute(route, [], [soft]);

            expect(straightened).toEqual(route);
        });

        test('flattens a stair-step run even when the straight line grazes a soft obstacle', () => {
            // Cell-scale staircase weaving beside a group border: the
            // straight replacement is slightly worse on soft cost but must
            // still win, because the staircase is a lattice artifact.
            const soft = {
                x1: 20,
                y1: 0,
                x2: 200,
                y2: 200,
                boundaryBand: 22,
                borderWeight: 450,
                interiorWeight: 180,
            };
            const staircase = [
                { x: 0, y: 0 },
                { x: 14, y: 0 },
                { x: 14, y: 14 },
                { x: 0, y: 14 },
                { x: 0, y: 28 },
                { x: 14, y: 28 },
                { x: 14, y: 42 },
                { x: 0, y: 42 },
                { x: 0, y: 56 },
            ];

            const straightened = renderer._straightenOrthogonalRoute(staircase, [], [soft]);

            expect(straightened.length).toBeLessThanOrEqual(3);
        });

        test('passes short routes through unchanged', () => {
            const route = [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
            ];
            expect(renderer._straightenOrthogonalRoute(route, [], [])).toEqual(route);
        });
    });

    describe('calculateSoftObstaclePenalty', () => {
        test('returns 0 when there are no soft obstacles', () => {
            expect(renderer.calculateSoftObstaclePenalty({ x: 0, y: 0 }, { x: 10, y: 0 }, [])).toBe(
                0
            );
        });

        test('penalizes a segment running through a soft obstacle interior', () => {
            const soft = {
                x1: 0,
                y1: -10,
                x2: 100,
                y2: 10,
                boundaryBand: 5,
                borderWeight: 100,
                interiorWeight: 50,
            };
            // Vertical segment at x=50 (well inside [0,100], outside the border band) spanning the full y-overlap.
            const penalty = renderer.calculateSoftObstaclePenalty(
                { x: 50, y: -5 },
                { x: 50, y: 5 },
                [soft]
            );
            expect(penalty).toBe(50);
        });

        test('penalizes more heavily near the soft-obstacle border than far away', () => {
            const soft = {
                x1: 0,
                y1: 0,
                x2: 100,
                y2: 100,
                boundaryBand: 20,
                borderWeight: 100,
                interiorWeight: 0,
            };
            const near = renderer.calculateSoftObstaclePenalty({ x: -5, y: 10 }, { x: -5, y: 90 }, [
                soft,
            ]);
            const far = renderer.calculateSoftObstaclePenalty(
                { x: -50, y: 10 },
                { x: -50, y: 90 },
                [soft]
            );
            expect(near).toBeGreaterThan(far);
        });
    });

    describe('calculatePathCost', () => {
        test('returns Infinity for fewer than 2 points', () => {
            expect(renderer.calculatePathCost([{ x: 0, y: 0 }], [])).toBe(Infinity);
        });

        test('sums Manhattan distance across the polyline', () => {
            const points = [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
                { x: 10, y: 5 },
            ];
            expect(renderer.calculatePathCost(points, [])).toBe(15);
        });
    });

    describe('buildOrthogonalWaypoints / findObstacleAwareOrthogonalRoute', () => {
        test('builds a direct route when no obstacles are present', () => {
            const from = { x: 0, y: 0 };
            const to = { x: 100, y: 50 };
            const route = renderer.findObstacleAwareOrthogonalRoute(from, to, [], []);
            expect(route[0]).toEqual(from);
            expect(route[route.length - 1]).toEqual(to);
        });

        test('routes around an obstacle directly between two points', () => {
            const from = { x: 0, y: 50 };
            const to = { x: 100, y: 50 };
            const obstacle = { x1: 40, y1: 0, x2: 60, y2: 100 };

            const route = renderer.findObstacleAwareOrthogonalRoute(from, to, [obstacle], []);
            const segmentsClear = renderer.isPathClear(route, [obstacle]);

            expect(segmentsClear).toBe(true);
            expect(route[0]).toEqual(from);
            expect(route[route.length - 1]).toEqual(to);
        });
    });

    describe('createPolylinePath', () => {
        test('builds an SVG M/L path from points', () => {
            const points = [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
                { x: 10, y: 10 },
            ];
            expect(renderer.createPolylinePath(points)).toBe('M 0 0 L 10 0 L 10 10');
        });

        test('returns empty string for fewer than 2 points', () => {
            expect(renderer.createPolylinePath([{ x: 0, y: 0 }])).toBe('');
        });
    });

    describe('createRoundedOrthogonalPath', () => {
        test('returns empty string for fewer than 2 points', () => {
            expect(renderer.createRoundedOrthogonalPath([{ x: 0, y: 0 }])).toBe('');
        });

        test('inserts a quadratic curve command at a bend', () => {
            const points = [
                { x: 0, y: 0 },
                { x: 20, y: 0 },
                { x: 20, y: 20 },
            ];
            const d = renderer.createRoundedOrthogonalPath(points, 5);
            expect(d).toContain('Q');
            expect(d.startsWith('M 0 0')).toBe(true);
        });
    });

    describe('createCurvedPath', () => {
        test('produces a path starting and ending at the given points', () => {
            const from = { x: 0, y: 0 };
            const to = { x: 100, y: 50 };
            const d = renderer.createCurvedPath(from, to);
            expect(d.startsWith('M 0 0')).toBe(true);
            expect(d.endsWith('100 50')).toBe(true);
        });

        test('falls back to the plain S-curve when the direct path is already clear', () => {
            const from = { x: 0, y: 50 };
            const to = { x: 100, y: 50 };
            const fromEl = document.createElement('div');
            const toEl = document.createElement('div');
            renderer.getRoutingObstacles = () => [];
            renderer.getRoutingSoftObstacles = () => [];

            const withEls = renderer.createCurvedPath(from, to, from, to, fromEl, toEl);
            const withoutEls = renderer.createCurvedPath(from, to, from, to);
            expect(withEls).toBe(withoutEls);
        });

        test('routes through obstacle-aware waypoints as a smooth spline when the direct path is blocked', () => {
            const from = { x: 0, y: 50 };
            const to = { x: 100, y: 50 };
            const obstacle = { x1: 40, y1: 0, x2: 60, y2: 100 };
            const fromEl = document.createElement('div');
            const toEl = document.createElement('div');
            renderer.getRoutingObstacles = () => [obstacle];
            renderer.getRoutingSoftObstacles = () => [];

            const d = renderer.createCurvedPath(from, to, from, to, fromEl, toEl);

            expect(d.startsWith('M 0 50')).toBe(true);
            expect(d).toContain('C');
            // Must differ from the plain (obstacle-blind) S-curve, since it now bends
            // around the obstacle instead of cutting straight through it.
            expect(d).not.toBe(renderer.createCurvedPath(from, to, from, to));
        });
    });

    describe('createSmoothPathThroughPoints', () => {
        test('returns empty string for fewer than 2 points', () => {
            expect(renderer.createSmoothPathThroughPoints([{ x: 0, y: 0 }])).toBe('');
        });

        test('returns a straight line for exactly 2 points', () => {
            const d = renderer.createSmoothPathThroughPoints([
                { x: 0, y: 0 },
                { x: 10, y: 10 },
            ]);
            expect(d).toBe('M 0 0 L 10 10');
        });

        test('passes through every intermediate waypoint via cubic-bezier segments', () => {
            const points = [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
                { x: 10, y: 10 },
                { x: 20, y: 10 },
            ];
            const d = renderer.createSmoothPathThroughPoints(points);
            expect(d.startsWith('M 0 0')).toBe(true);
            expect(d).toContain('C');
            expect(d.endsWith('20 10')).toBe(true);
        });
    });

    describe('renderBridges', () => {
        test('draws a bridge gap where a horizontal and vertical connection cross', () => {
            renderer.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

            const makePath = d => {
                const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                path.setAttribute('class', 'connection-line');
                path.setAttribute('d', d);
                renderer.svgLayer.appendChild(path);
                return path;
            };

            makePath('M 0 50 L 100 50'); // horizontal
            makePath('M 50 0 L 50 100'); // vertical, crosses the horizontal segment in the middle

            renderer.renderBridges();

            const lines = renderer.svgLayer.querySelectorAll('line');
            expect(lines.length).toBeGreaterThan(0);
        });

        test('does nothing when fewer than two connection paths exist', () => {
            renderer.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('class', 'connection-line');
            path.setAttribute('d', 'M 0 0 L 10 0');
            renderer.svgLayer.appendChild(path);

            renderer.renderBridges();
            expect(renderer.svgLayer.querySelectorAll('line').length).toBe(0);
        });
    });

    describe('renderRelationships onlyTable partial render', () => {
        const makeFakeTable = (x, y, width, height, name) => {
            const el = document.createElement('div');
            el.setAttribute('data-table-name', name);
            Object.defineProperty(el, 'offsetLeft', { value: x, configurable: true });
            Object.defineProperty(el, 'offsetTop', { value: y, configurable: true });
            Object.defineProperty(el, 'offsetWidth', { value: width, configurable: true });
            Object.defineProperty(el, 'offsetHeight', { value: height, configurable: true });
            return el;
        };

        beforeEach(() => {
            renderer.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            renderer.tables.set('a', { element: makeFakeTable(0, 0, 100, 50, 'a') });
            renderer.tables.set('b', { element: makeFakeTable(300, 0, 100, 50, 'b') });
            renderer.tables.set('c', { element: makeFakeTable(0, 300, 100, 50, 'c') });
            renderer.relationships = [
                { from: 'a', to: 'b', fromField: 'x', toField: 'y', cardinality: 'many-to-one' },
                { from: 'b', to: 'c', fromField: 'p', toField: 'q', cardinality: 'many-to-one' },
            ];
        });

        test('only recreates connections touching the given table, leaving the rest untouched', () => {
            renderer.renderRelationships('orthogonal', false);
            const beforePaths = Array.from(
                renderer.svgLayer.querySelectorAll('path.connection-line')
            );
            expect(beforePaths).toHaveLength(2);
            const untouchedPath = beforePaths.find(
                p => p.getAttribute('data-from') === 'b' && p.getAttribute('data-to') === 'c'
            );

            renderer.renderRelationships('orthogonal', false, { onlyTable: 'a' });

            const afterPaths = Array.from(
                renderer.svgLayer.querySelectorAll('path.connection-line')
            );
            expect(afterPaths).toHaveLength(2);

            const bcPathAfter = afterPaths.find(
                p => p.getAttribute('data-from') === 'b' && p.getAttribute('data-to') === 'c'
            );
            expect(bcPathAfter).toBe(untouchedPath);

            const abPathAfter = afterPaths.find(
                p => p.getAttribute('data-from') === 'a' && p.getAttribute('data-to') === 'b'
            );
            expect(abPathAfter).not.toBeUndefined();
            expect(abPathAfter).not.toBe(
                beforePaths.find(p => p.getAttribute('data-from') === 'a')
            );
        });

        test('with no onlyTable, every connection is rebuilt', () => {
            renderer.renderRelationships('orthogonal', false);
            const beforePaths = Array.from(
                renderer.svgLayer.querySelectorAll('path.connection-line')
            );

            renderer.renderRelationships('orthogonal', false);

            const afterPaths = Array.from(
                renderer.svgLayer.querySelectorAll('path.connection-line')
            );
            expect(afterPaths).toHaveLength(2);
            afterPaths.forEach(p => expect(beforePaths).not.toContain(p));
        });
    });

    describe('search / neighbour filter on labels and bridges (#82)', () => {
        const makeFakeTable = (x, y, name) => {
            const el = document.createElement('div');
            el.setAttribute('data-table-name', name);
            Object.defineProperty(el, 'offsetLeft', { value: x, configurable: true });
            Object.defineProperty(el, 'offsetTop', { value: y, configurable: true });
            Object.defineProperty(el, 'offsetWidth', { value: 100, configurable: true });
            Object.defineProperty(el, 'offsetHeight', { value: 50, configurable: true });
            return el;
        };

        beforeEach(() => {
            // jsdom has no SVG geometry; labels need path length/points
            SVGElement.prototype.getTotalLength = () => 200;
            SVGElement.prototype.getPointAtLength = len => ({ x: len, y: 0 });
            renderer.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            renderer.tables.set('a', { element: makeFakeTable(0, 0, 'a') });
            renderer.tables.set('b', { element: makeFakeTable(300, 0, 'b') });
            renderer.tables.set('c', { element: makeFakeTable(0, 300, 'c') });
            renderer.relationships = [
                { from: 'a', to: 'b', fromField: 'x', toField: 'y', cardinality: 'many-to-one' },
                { from: 'b', to: 'c', fromField: 'p', toField: 'q', cardinality: 'many-to-one' },
            ];
        });

        afterEach(() => {
            delete SVGElement.prototype.getTotalLength;
            delete SVGElement.prototype.getPointAtLength;
        });

        const dimmedPairs = selector =>
            Array.from(renderer.svgLayer.querySelectorAll(selector))
                .filter(el => el.classList.contains('search-dimmed'))
                .map(el => `${el.getAttribute('data-from')}>${el.getAttribute('data-to')}`);

        test('dims labels of non-matching edges and survives re-rendering', () => {
            renderer.renderRelationships('orthogonal', true);
            renderer.setNeighbourFilter(new Set(['a', 'b']));
            expect(dimmedPairs('text.cardinality-text')).toEqual(['b>c', 'b>c']);

            renderer.renderRelationships('orthogonal', true);
            expect(dimmedPairs('text.cardinality-text')).toEqual(['b>c', 'b>c']);
            expect(dimmedPairs('path.connection-line')).toEqual(['b>c']);
            expect(renderer.tables.get('c').element.classList.contains('search-dimmed')).toBe(true);
        });

        test('dims bridges with their owning path and survives re-rendering', () => {
            const addPath = (d, from, to) => {
                const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                path.setAttribute('class', 'connection-line');
                path.setAttribute('d', d);
                path.setAttribute('data-from', from);
                path.setAttribute('data-to', to);
                renderer.svgLayer.appendChild(path);
            };
            addPath('M 0 50 L 100 50', 'a', 'b');
            addPath('M 50 0 L 50 100', 'b', 'c');
            renderer.renderBridges();
            const ticks = renderer.svgLayer.querySelectorAll('line.bridge-line[data-from]');
            expect(ticks).toHaveLength(1);

            renderer.setNeighbourFilter(new Set(['a', 'b']));
            expect(dimmedPairs('line.bridge-line')).toEqual(['b>c']);
        });

        test('edge keys keep only the listed connections bright (join path)', () => {
            renderer.relationships.push({
                from: 'a',
                to: 'b',
                fromField: 'z',
                toField: 'y',
                cardinality: 'many-to-one',
            });
            renderer.renderRelationships('orthogonal', true);
            const brightFields = () =>
                Array.from(renderer.svgLayer.querySelectorAll('path.connection-line'))
                    .filter(el => !el.classList.contains('search-dimmed'))
                    .map(el => el.getAttribute('data-from-field'));

            renderer.setNeighbourFilter(
                new Set(['a', 'b']),
                new Set([edgeKey('a', 'x', 'b', 'y')])
            );
            expect(brightFields()).toEqual(['x']);
            expect(renderer.tables.get('a').element.classList.contains('search-dimmed')).toBe(
                false
            );
            expect(renderer.tables.get('c').element.classList.contains('search-dimmed')).toBe(true);

            renderer.renderRelationships('orthogonal', true);
            expect(brightFields()).toEqual(['x']);

            renderer.setNeighbourFilter(null);
            expect(brightFields()).toEqual(['x', 'p', 'z']);
        });

        test('highlightTable dims labels of unrelated edges and is re-applied after render', () => {
            renderer.renderRelationships('orthogonal', true);
            renderer.highlightTable('a');
            const opacities = () =>
                Array.from(renderer.svgLayer.querySelectorAll('text.cardinality-text')).map(
                    el => `${el.getAttribute('data-from')}:${el.style.opacity}`
                );
            expect(opacities()).toEqual(['a:1', 'a:1', 'b:0.2', 'b:0.2']);

            renderer.renderRelationships('orthogonal', true);
            expect(opacities()).toEqual(['a:1', 'a:1', 'b:0.2', 'b:0.2']);

            renderer.clearHighlights();
            renderer.renderRelationships('orthogonal', true);
            expect(opacities()).toEqual(['a:', 'a:', 'b:', 'b:']);
        });
    });

    describe('column names with selector-special characters', () => {
        const makeTable = (name, x, fields) => {
            const el = document.createElement('div');
            el.setAttribute('data-table-name', name);
            const dims = { offsetLeft: x, offsetTop: 0, offsetWidth: 100, offsetHeight: 50 };
            Object.entries(dims).forEach(([k, v]) =>
                Object.defineProperty(el, k, { value: v, configurable: true })
            );
            fields.forEach(f => {
                const field = document.createElement('div');
                field.className = 'field';
                field.setAttribute('data-field', f);
                el.appendChild(field);
            });
            return el;
        };

        test('renders connectors for names containing quotes, brackets and backslashes', () => {
            renderer.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            renderer.tables.set('a', { element: makeTable('a', 0, ['a"b]', 'x\\y', 'id']) });
            renderer.tables.set('b', { element: makeTable('b', 300, ['id']) });
            renderer.relationships = [
                {
                    from: 'a',
                    to: 'b',
                    fromField: 'a"b]',
                    toField: 'id',
                    cardinality: 'many-to-one',
                },
                {
                    from: 'a',
                    to: 'b',
                    fromField: 'x\\y',
                    toField: 'id',
                    cardinality: 'many-to-one',
                },
                { from: 'a', to: 'b', fromField: 'id', toField: 'id', cardinality: 'many-to-one' },
            ];

            renderer.renderRelationships('curved', false);

            expect(renderer.svgLayer.querySelectorAll('path.connection-line')).toHaveLength(3);
        });

        test('one failing relationship does not abort the others', () => {
            const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
            renderer.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            renderer.tables.set('a', { element: makeTable('a', 0, ['id']) });
            renderer.tables.set('b', { element: makeTable('b', 300, ['id']) });
            renderer.relationships = [
                { from: 'a', to: 'b', fromField: 'id', toField: 'id', cardinality: 'many-to-one' },
                { from: 'b', to: 'a', fromField: 'id', toField: 'id', cardinality: 'many-to-one' },
            ];
            const original = renderer.createConnectionPath.bind(renderer);
            let calls = 0;
            renderer.createConnectionPath = (...args) => {
                if (calls++ === 0) throw new Error('boom');
                return original(...args);
            };

            renderer.renderRelationships('curved', false);

            expect(renderer.svgLayer.querySelectorAll('path.connection-line')).toHaveLength(1);
            expect(warn).toHaveBeenCalled();
            warn.mockRestore();
        });
    });

    describe('schema diff highlights (#144)', () => {
        const tableData = {
            columns: [
                { name: 'id', type: 'INTEGER' },
                { name: 'email', type: 'TEXT' },
            ],
        };
        const marks = {
            tables: { users: 'changed', audit: 'added' },
            columns: { users: { email: 'changed' } },
        };

        beforeEach(() => {
            renderer.canvas = document.createElement('div');
        });

        test('marks tables rendered after the highlights are set', () => {
            renderer.setDiffHighlights(marks);
            const users = renderer.renderTable('users', tableData, { x: 0, y: 0 });
            const audit = renderer.renderTable('audit', tableData, { x: 0, y: 0 });
            expect(users.classList.contains('diff-changed')).toBe(true);
            expect(audit.classList.contains('diff-added')).toBe(true);
            const fields = [...users.querySelectorAll('.field')];
            expect(fields.map(f => f.className)).toEqual(['field', 'field diff-changed']);
        });

        test('clearing removes the marks from mounted tables', () => {
            const users = renderer.renderTable('users', tableData, { x: 0, y: 0 });
            renderer.setDiffHighlights(marks);
            expect(users.classList.contains('diff-changed')).toBe(true);
            renderer.setDiffHighlights(null);
            expect(users.classList.contains('diff-changed')).toBe(false);
            expect(users.querySelector('.diff-changed')).toBeNull();
        });
    });

    describe('column edit controls (#145)', () => {
        const tableData = {
            columns: [
                { name: 'id', type: 'INTEGER' },
                { name: 'email', type: 'TEXT' },
            ],
        };

        beforeEach(() => {
            renderer.canvas = document.createElement('div');
        });

        test('header + and per-column rename/delete emit er:column-edit', () => {
            const users = renderer.renderTable('users', tableData, { x: 0, y: 0 });
            const events = [];
            renderer.canvas.addEventListener('er:column-edit', e => events.push(e.detail));

            users.querySelector('.table-add-column-btn').click();
            const email = users.querySelector('[data-field="email"]');
            email.querySelector('.field-rename-btn').click();
            email.querySelector('.field-delete-btn').click();

            expect(events).toEqual([
                { action: 'add', tableName: 'users' },
                { action: 'rename', tableName: 'users', columnName: 'email' },
                { action: 'delete', tableName: 'users', columnName: 'email' },
            ]);
            expect(email.querySelector('.field-fk-handle')).not.toBeNull();
        });

        test('the table move-to-group control emits er:table-edit (#169)', () => {
            const users = renderer.renderTable('users', tableData, { x: 0, y: 0 });
            const events = [];
            renderer.canvas.addEventListener('er:table-edit', e => events.push(e.detail));
            users.querySelector('.table-group-btn').click();
            expect(events).toEqual([{ action: 'group', tableName: 'users' }]);
        });
    });

    describe('group edit controls (#169)', () => {
        const bounds = { x: 0, y: 0, width: 300, height: 200 };

        test('the group header has rename, colour and delete controls', () => {
            const group = renderer.createGroupElement(
                { name: 'Sales', color: '#FF6B6B', tables: ['a'] },
                bounds
            );
            const actions = group.querySelector('.group-title .group-actions');
            expect(actions.querySelector('.group-rename-btn').title).toBe('Rename group');
            expect(actions.querySelector('.group-delete-btn')).not.toBeNull();
            const color = actions.querySelector('input.group-color-input');
            expect(color.type).toBe('color');
            expect(color.value).toBe('#ff6b6b');
        });

        test('toHexColor expands short and rgb() colours, falling back for unknown ones', () => {
            expect(renderer.toHexColor('#abc')).toBe('#aabbcc');
            expect(renderer.toHexColor('rgb(1, 2, 255)')).toBe('#0102ff');
            expect(renderer.toHexColor('not a colour')).toBe('#4a9eff');
        });
    });

    describe('NOT NULL and default display (#172)', () => {
        const tableData = {
            columns: [
                { name: 'id', type: 'INTEGER', primary_key: true, not_null: true },
                { name: 'email', type: 'TEXT', not_null: true },
                { name: 'status', type: 'TEXT', default: 'active' },
                { name: 'level', type: 'INTEGER', default: 0 },
                { name: 'nick', type: 'TEXT' },
            ],
        };

        beforeEach(() => {
            renderer.canvas = document.createElement('div');
        });

        test('shows an NN badge on non-key NOT NULL columns only', () => {
            const users = renderer.renderTable('users', tableData, { x: 0, y: 0 });
            const field = name => users.querySelector(`[data-field="${name}"]`);
            expect(field('email').querySelector('.nn-badge').title).toBe('NOT NULL');
            expect(field('id').querySelector('.nn-badge')).toBeNull();
            expect(field('nick').querySelector('.nn-badge')).toBeNull();
            // The badge adds no text, so the field name stays clean
            expect(field('email').querySelector('.field-name').textContent).toBe('email');
        });

        test('shows the default beside the type, only when one is set', () => {
            const users = renderer.renderTable('users', tableData, { x: 0, y: 0 });
            const field = name => users.querySelector(`[data-field="${name}"]`);
            expect(field('status').querySelector('.field-default').textContent).toBe('= active');
            expect(field('status').querySelector('.field-type').textContent).toBe('TEXT');
            expect(field('level').querySelector('.field-default').textContent).toBe('= 0');
            expect(field('nick').querySelector('.field-default')).toBeNull();
            expect(field('nick').querySelector('.field-type-row')).toBeNull();
        });
    });

    describe('index badge (#174)', () => {
        beforeEach(() => {
            renderer.canvas = document.createElement('div');
        });

        test('shows an IX badge listing the indexes on each indexed column', () => {
            const person = renderer.renderTable(
                'person',
                {
                    columns: [
                        { name: 'id', type: 'INT', primary_key: true },
                        { name: 'first_name', type: 'TEXT' },
                        { name: 'last_name', type: 'TEXT' },
                    ],
                    indexes: [
                        { columns: ['last_name', 'first_name'], name: 'ix_person_name' },
                        { columns: ['first_name'], unique: true },
                    ],
                },
                { x: 0, y: 0 }
            );
            const badge = name =>
                person.querySelector(`[data-field="${name}"]`).querySelector('.ix-badge');
            expect(badge('first_name').title).toBe(
                'Index ix_person_name (last_name, first_name)\nUnique index (first_name)'
            );
            expect(badge('last_name').title).toBe('Index ix_person_name (last_name, first_name)');
            expect(badge('id')).toBeNull();
        });
    });

    describe('enum types (#175)', () => {
        beforeEach(() => {
            renderer.canvas = document.createElement('div');
        });

        test('lists an enum column type’s values in its tooltip', () => {
            renderer.enums = { order_status: ['pending', 'paid'] };
            const orders = renderer.renderTable(
                'orders',
                {
                    columns: [
                        { name: 'id', type: 'INT', primary_key: true },
                        { name: 'status', type: 'order_status' },
                    ],
                },
                { x: 0, y: 0 }
            );
            const type = name =>
                orders.querySelector(`[data-field="${name}"]`).querySelector('.field-type');
            expect(type('status').textContent).toBe('order_status');
            expect(type('status').title).toBe('Enum order_status: pending, paid');
            expect(type('status').classList.contains('field-type-enum')).toBe(true);
            expect(type('id').title).toBe('');
            expect(type('id').classList.contains('field-type-enum')).toBe(false);
        });
    });

    describe('composite foreign keys (#173)', () => {
        const tables = {
            order_lines: {
                columns: [
                    { name: 'order_id', type: 'INT', primary_key: true },
                    { name: 'line_no', type: 'INT', primary_key: true },
                ],
            },
            shipments: {
                columns: [
                    { name: 'id', type: 'INT', primary_key: true },
                    { name: 'note', type: 'TEXT' },
                    { name: 'order_id', type: 'INT' },
                    { name: 'line_no', type: 'INT' },
                    { name: 'carrier_id', type: 'INT', foreign_key: { table: 'order_lines' } },
                ],
                foreign_keys: [
                    {
                        columns: ['order_id', 'line_no'],
                        references: { table: 'order_lines', columns: ['order_id', 'line_no'] },
                        cardinality: 'one-to-one',
                    },
                ],
            },
        };

        beforeEach(() => {
            renderer.canvas = document.createElement('div');
            renderer.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        });

        test('a composite FK is one relationship anchored at its first column pair', () => {
            renderer.extractRelationships(tables);
            expect(renderer.relationships).toEqual([
                {
                    from: 'shipments',
                    to: 'order_lines',
                    fromField: 'carrier_id',
                    toField: undefined,
                    cardinality: 'many-to-one',
                },
                {
                    from: 'shipments',
                    to: 'order_lines',
                    fromField: 'order_id',
                    toField: 'order_id',
                    cardinality: 'one-to-one',
                },
            ]);
        });

        test('draws one connector per FK, a composite FK included', () => {
            renderer.extractRelationships(tables);
            Object.entries(tables).forEach(([name, data]) => {
                const element = renderer.renderTable(name, data, { x: 0, y: 0 });
                renderer.tables.set(name, { element });
            });

            renderer.renderRelationships('straight', false);

            const paths = [...renderer.svgLayer.querySelectorAll('path.connection-line')];
            expect(paths).toHaveLength(2);
            expect(paths[1].getAttribute('data-from-field')).toBe('order_id');
            expect(paths[1].getAttribute('data-to-field')).toBe('order_id');
        });

        test('marks composite FK columns with the FK icon', () => {
            const el = renderer.renderTable('shipments', tables.shipments, { x: 0, y: 0 });
            const icon = name => el.querySelector(`[data-field="${name}"] .fk-icon`);
            expect(icon('order_id').title).toBe('Foreign Key (composite) -> order_lines.order_id');
            expect(icon('line_no').title).toBe('Foreign Key (composite) -> order_lines.line_no');
            expect(icon('note')).toBeNull();
            expect(icon('carrier_id')).not.toBeNull();
        });

        test('key-ref-only mode keeps composite FK columns', () => {
            const { visibleColumns } = renderer.filterColumns(
                tables.shipments.columns,
                'key-ref-only',
                renderer.compositeFkColumns(tables.shipments)
            );
            expect(visibleColumns.map(c => c.name)).toEqual([
                'id',
                'order_id',
                'line_no',
                'carrier_id',
            ]);
        });
    });

    describe('virtualized edges with one unmounted endpoint (#79)', () => {
        const mkEl = (left, top, name) => {
            const el = document.createElement('div');
            el.setAttribute('data-table-name', name);
            const dims = { offsetLeft: left, offsetTop: top, offsetWidth: 200, offsetHeight: 100 };
            Object.entries(dims).forEach(([k, v]) =>
                Object.defineProperty(el, k, { value: v, configurable: true })
            );
            return el;
        };

        beforeEach(() => {
            renderer.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            renderer.relationships = [
                {
                    from: 'orders',
                    to: 'customers',
                    fromField: 'customer_id',
                    toField: 'id',
                    cardinality: 'many-to-one',
                },
            ];
        });

        test('draws the connector when only one end is mounted', () => {
            renderer.tables.set('orders', { element: mkEl(0, 0, 'orders') });
            renderer.tables.set('customers', {
                element: null,
                position: { x: 1500, y: 0 },
                dimensions: { width: 200, height: 100 },
            });

            renderer.renderRelationships('straight', false);

            const paths = renderer.svgLayer.querySelectorAll('path.connection-line');
            expect(paths).toHaveLength(1);
            const d = paths[0].getAttribute('d');
            expect(d).not.toContain('NaN');
            // docks on the unmounted table's left edge, at its vertical centre
            expect(d.trim().endsWith('1500 50')).toBe(true);
        });

        test('still skips the edge when both ends are unmounted', () => {
            const unmounted = x => ({
                element: null,
                position: { x, y: 0 },
                dimensions: { width: 200, height: 100 },
            });
            renderer.tables.set('orders', unmounted(0));
            renderer.tables.set('customers', unmounted(1500));

            renderer.renderRelationships('straight', false);

            expect(renderer.svgLayer.querySelectorAll('path.connection-line')).toHaveLength(0);
        });
    });

    describe('updateVirtualViewport incremental re-route (#80)', () => {
        const mkEl = (left, name) => {
            const el = document.createElement('div');
            el.setAttribute('data-table-name', name);
            const dims = { offsetLeft: left, offsetTop: 0, offsetWidth: 200, offsetHeight: 100 };
            Object.entries(dims).forEach(([k, v]) =>
                Object.defineProperty(el, k, { value: v, configurable: true })
            );
            return el;
        };

        test('re-routes only edges incident to tables whose mounted state changed', () => {
            renderer.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            renderer.virtualizationActive = true;
            renderer.renderSettings = { lineStyle: 'straight', showCardinality: false };
            const xs = { a: 0, b: 300, c: 600, d: 20000 };
            Object.entries(xs).forEach(([name, x]) => {
                renderer.tables.set(name, {
                    data: {},
                    element: x < 20000 ? mkEl(x, name) : null,
                    position: { x, y: 0 },
                    dimensions: { width: 200, height: 100 },
                });
            });
            renderer.renderTable = (name, data, position) => {
                renderer.tables.get(name).element = mkEl(position.x, name);
            };
            renderer.relationships = [
                { from: 'a', to: 'b', fromField: 'x', toField: 'y', cardinality: 'many-to-one' },
                { from: 'b', to: 'c', fromField: 'x', toField: 'y', cardinality: 'many-to-one' },
                { from: 'c', to: 'd', fromField: 'x', toField: 'y', cardinality: 'many-to-one' },
            ];
            renderer.renderRelationships('straight', false);
            expect(renderer.svgLayer.querySelectorAll('path.connection-line')).toHaveLength(3);

            const spy = jest.spyOn(renderer, 'createConnectionPath');
            const changed = renderer.updateVirtualViewport({
                x: 0,
                y: 0,
                width: 30000,
                height: 1000,
            });

            expect(changed).toBe(true);
            expect(spy).toHaveBeenCalledTimes(1);
            expect(renderer.svgLayer.querySelectorAll('path.connection-line')).toHaveLength(3);
        });
    });

    describe('self-referencing relationships', () => {
        test('renders a loop path outside the table edge for a self-referencing FK', () => {
            const el = document.createElement('div');
            const dims = { offsetLeft: 100, offsetTop: 100, offsetWidth: 200, offsetHeight: 150 };
            Object.entries(dims).forEach(([k, v]) =>
                Object.defineProperty(el, k, { value: v, configurable: true })
            );
            renderer.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            renderer.tables.set('emp', { element: el });
            renderer.relationships = [
                {
                    from: 'emp',
                    to: 'emp',
                    fromField: 'manager_id',
                    toField: 'id',
                    cardinality: 'many-to-one',
                },
            ];

            renderer.renderRelationships('curved', false);

            const paths = renderer.svgLayer.querySelectorAll('path.connection-line');
            expect(paths).toHaveLength(1);
            const d = paths[0].getAttribute('d');
            expect(d).toMatch(/^M 300 \d+/);
            expect(d).toContain('C 340');
            expect(d).not.toContain('NaN');
        });
    });

    describe('egress direction for horizontally overlapping tables (#77)', () => {
        test('egress points leave outward from the docked sides', () => {
            const mkEl = (left, top) => {
                const el = document.createElement('div');
                const dims = {
                    offsetLeft: left,
                    offsetTop: top,
                    offsetWidth: 280,
                    offsetHeight: 100,
                };
                Object.entries(dims).forEach(([k, v]) =>
                    Object.defineProperty(el, k, { value: v, configurable: true })
                );
                return el;
            };
            // child (x 200-480) sits under parent (x 100-380): child docks on its
            // left edge (200), parent on its right edge (380)
            const child = mkEl(200, 300);
            const parent = mkEl(100, 50);
            const gap = renderer.connectorEgressGap;
            const d = renderer
                .createConnectionPath(
                    child,
                    parent,
                    { fromField: 'parent_id', toField: 'id' },
                    'straight'
                )
                .getAttribute('d');
            const nums = d.match(/-?\d+(\.\d+)?/g).map(Number);
            // polyline: from, fromOuter, toOuter, to (x,y pairs)
            const xs = nums.filter((_, i) => i % 2 === 0);
            expect(xs).toEqual([200, 200 - gap, 380 + gap, 380]);

            // curved fallback (no routing): control points also leave outward
            const pts = renderer.calculateFieldConnectionPoints(
                { x: 200, y: 300, width: 280, height: 100 },
                { x: 100, y: 50, width: 280, height: 100 },
                null,
                null
            );
            const fromOuter = { x: pts.from.x - gap, y: pts.from.y };
            const toOuter = { x: pts.to.x + gap, y: pts.to.y };
            const curved = renderer.createCurvedPath(pts.from, pts.to, fromOuter, toOuter);
            const m = curved.match(/C (-?[\d.]+) [\d.]+, (-?[\d.]+)/);
            expect(Number(m[1])).toBeLessThan(fromOuter.x);
            expect(Number(m[2])).toBeGreaterThan(toOuter.x);
        });
    });

    describe('measureAndCacheTableDimensions / applyTablePositions', () => {
        const makeFakeTable = (x, y, width, height, name) => {
            const el = document.createElement('div');
            el.setAttribute('data-table-name', name);
            Object.defineProperty(el, 'offsetLeft', { value: x, configurable: true });
            Object.defineProperty(el, 'offsetTop', { value: y, configurable: true });
            Object.defineProperty(el, 'offsetWidth', { value: width, configurable: true });
            Object.defineProperty(el, 'offsetHeight', { value: height, configurable: true });
            return el;
        };

        test('reports changed and updates the dimension cache when rendered size differs from the estimate', () => {
            const tablesData = { a: { columns: [] } };
            renderer.tables.set('a', {
                element: makeFakeTable(0, 0, 240, 500, 'a'),
                position: { x: 0, y: 0 },
                dimensions: { width: 240, height: 120 },
            });

            const changed = renderer.measureAndCacheTableDimensions(tablesData);
            expect(changed).toBe(true);
            expect(renderer.tables.get('a').dimensions).toEqual({ width: 240, height: 500 });
        });

        test('is idempotent — a second call right after reports no further change', () => {
            const tablesData = { a: { columns: [] } };
            renderer.tables.set('a', {
                element: makeFakeTable(0, 0, 240, 500, 'a'),
                position: { x: 0, y: 0 },
                dimensions: { width: 240, height: 120 },
            });

            renderer.measureAndCacheTableDimensions(tablesData);
            const secondCall = renderer.measureAndCacheTableDimensions(tablesData);
            expect(secondCall).toBe(false);
        });

        test('applyTablePositions updates both the entry and the mounted element style', () => {
            const el = makeFakeTable(0, 0, 200, 100, 'a');
            renderer.tables.set('a', { element: el, position: { x: 0, y: 0 } });

            renderer.applyTablePositions({ a: { x: 42, y: 84 } });

            expect(renderer.tables.get('a').position).toEqual({ x: 42, y: 84 });
            expect(el.style.left).toBe('42px');
            expect(el.style.top).toBe('84px');
        });

        test('does not cache a collapsed group pill size under its member tables, and expanding re-measures them', () => {
            const tablesData = { ma: { columns: [] }, mb: { columns: [] } };
            const groups = { g: { name: 'G', tables: ['ma', 'mb'] } };
            const positions = { ma: { x: 10, y: 20 }, mb: { x: 300, y: 20 } };
            layoutEngine.tableDimensions.clear();
            const estimated = layoutEngine.getTableDimensions('ma', tablesData.ma);

            renderer.canvas = document.createElement('div');
            renderer.renderCollapsedGroupNode('g', groups.g, positions);
            const pill = renderer.tables.get('ma').element;
            Object.defineProperty(pill, 'offsetWidth', { value: 200, configurable: true });
            Object.defineProperty(pill, 'offsetHeight', { value: 36, configurable: true });

            expect(renderer.measureAndCacheTableDimensions(tablesData)).toBe(false);
            expect(layoutEngine.getTableDimensions('ma', tablesData.ma)).toEqual(estimated);
            renderer.applyTablePositions({ ma: { x: 500, y: 500 }, mb: { x: 600, y: 600 } });
            expect(pill.style.left).toBe('10px');

            // Expand: members mount as real tables and are measured with their own size
            renderer.tables.clear();
            renderer.tables.set('ma', {
                element: makeFakeTable(0, 0, 240, 500, 'ma'),
                position: { x: 10, y: 20 },
                dimensions: estimated,
            });
            expect(renderer.measureAndCacheTableDimensions(tablesData)).toBe(true);
            expect(layoutEngine.getTableDimensions('ma', tablesData.ma)).toEqual({
                width: 240,
                height: 500,
            });
        });
    });
});
