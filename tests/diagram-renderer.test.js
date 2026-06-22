// Test Suite for Diagram Renderer (routing/pathfinding internals)

import { DiagramRenderer, MinHeap } from '../js/diagram-renderer.js';

describe('MinHeap', () => {
    test('pop returns items in ascending f order', () => {
        const heap = new MinHeap();
        [{ id: 'a', f: 5 }, { id: 'b', f: 1 }, { id: 'c', f: 3 }, { id: 'd', f: 4 }, { id: 'e', f: 2 }]
            .forEach(item => heap.push(item));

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

    describe('shortestPath (A*)', () => {
        test('finds the known-shortest route on a small hand-built graph', () => {
            // start -- 1 -- mid -- 1 -- end   (direct path, cost 2)
            // start -- 5 -- end               (longer direct edge, cost 5)
            const graph = {
                nodes: {
                    start: { x: 0, y: 0 },
                    mid: { x: 1, y: 0 },
                    end: { x: 2, y: 0 }
                },
                edges: {
                    start: [{ to: 'mid', cost: 1 }, { to: 'end', cost: 5 }],
                    mid: [{ to: 'start', cost: 1 }, { to: 'end', cost: 1 }],
                    end: [{ to: 'mid', cost: 1 }, { to: 'start', cost: 5 }]
                }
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
                    end: { x: 10, y: 10 }
                },
                edges: {
                    start: [{ to: 'isolated', cost: 1 }],
                    isolated: [{ to: 'start', cost: 1 }],
                    end: []
                }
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
                    end: { x: 2, y: 0 }
                },
                edges: {
                    start: [{ to: 'viaShort', cost: 1 }, { to: 'viaLong', cost: 1 }],
                    viaShort: [{ to: 'start', cost: 1 }, { to: 'end', cost: 1 }],
                    viaLong: [{ to: 'start', cost: 1 }, { to: 'end', cost: 10 }],
                    end: [{ to: 'viaShort', cost: 1 }, { to: 'viaLong', cost: 10 }]
                }
            };

            const result = renderer.shortestPath(graph, 'start', 'end');
            expect(result.route).toEqual(['start', 'viaShort', 'end']);
            expect(result.cost).toBe(2);
        });
    });

    describe('isSegmentClear', () => {
        const obstacle = { x1: 10, y1: 10, x2: 20, y2: 20 };

        test('a horizontal segment passing through an obstacle is blocked', () => {
            expect(renderer.isSegmentClear({ x: 0, y: 15 }, { x: 30, y: 15 }, [obstacle])).toBe(false);
        });

        test('a vertical segment passing through an obstacle is blocked', () => {
            expect(renderer.isSegmentClear({ x: 15, y: 0 }, { x: 15, y: 30 }, [obstacle])).toBe(false);
        });

        test('a segment that does not intersect the obstacle is clear', () => {
            expect(renderer.isSegmentClear({ x: 0, y: 0 }, { x: 30, y: 0 }, [obstacle])).toBe(true);
        });

        test('a diagonal (non-axis-aligned) segment is never clear', () => {
            expect(renderer.isSegmentClear({ x: 0, y: 0 }, { x: 5, y: 5 }, [])).toBe(false);
        });

        test('a segment running exactly along the obstacle edge is clear (no overlap interior)', () => {
            expect(renderer.isSegmentClear({ x: 10, y: 0 }, { x: 10, y: 30 }, [obstacle])).toBe(true);
        });
    });

    describe('normalizeOrthogonalPoints', () => {
        test('collapses consecutive duplicate points', () => {
            const points = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }];
            expect(renderer.normalizeOrthogonalPoints(points)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }]);
        });

        test('collapses collinear middle points on a straight horizontal run', () => {
            const points = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }];
            expect(renderer.normalizeOrthogonalPoints(points)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }]);
        });

        test('collapses collinear middle points on a straight vertical run', () => {
            const points = [{ x: 0, y: 0 }, { x: 0, y: 5 }, { x: 0, y: 10 }];
            expect(renderer.normalizeOrthogonalPoints(points)).toEqual([{ x: 0, y: 0 }, { x: 0, y: 10 }]);
        });

        test('preserves a genuine bend', () => {
            const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
            expect(renderer.normalizeOrthogonalPoints(points)).toEqual(points);
        });
    });

    describe('extractLineSegments', () => {
        test('parses M/L commands into axis-aligned segments', () => {
            const d = 'M 0 0 L 10 0 L 10 10';
            expect(renderer.extractLineSegments(d)).toEqual([
                { x1: 0, y1: 0, x2: 10, y2: 0 },
                { x1: 10, y1: 0, x2: 10, y2: 10 }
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
            const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
            expect(renderer.isPathClear(points, [])).toBe(true);
        });

        test('false when any segment is blocked', () => {
            const obstacle = { x1: 5, y1: -5, x2: 6, y2: 5 };
            const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
            expect(renderer.isPathClear(points, [obstacle])).toBe(false);
        });
    });

    describe('uniquePoints', () => {
        test('removes duplicate coordinates and keeps a meaningful id', () => {
            const points = [{ x: 1, y: 1, id: null }, { x: 1, y: 1, id: 'start' }, { x: 2, y: 2, id: null }];
            const unique = renderer.uniquePoints(points);
            expect(unique).toHaveLength(2);
            expect(unique.find(p => p.x === 1 && p.y === 1).id).toBe('start');
        });
    });

    describe('buildOrthogonalGraph', () => {
        test('connects only axis-aligned point pairs with a clear line of sight', () => {
            const points = [
                { id: 'a', x: 0, y: 0 },
                { id: 'b', x: 10, y: 0 },
                { id: 'c', x: 10, y: 10 },
                { id: 'd', x: 5, y: 5 }
            ];
            const graph = renderer.buildOrthogonalGraph(points, []);

            // a-b share y, b-c share x: connected. a-d and d-c are diagonal: not connected.
            expect(graph.edges.a.map(e => e.to)).toEqual(['b']);
            expect(graph.edges.b.map(e => e.to).sort()).toEqual(['a', 'c']);
            expect(graph.edges.d).toEqual([]);
        });

        test('excludes edges blocked by an obstacle', () => {
            const points = [
                { id: 'a', x: 0, y: 0 },
                { id: 'b', x: 10, y: 0 }
            ];
            const obstacle = { x1: 4, y1: -5, x2: 6, y2: 5 };
            const graph = renderer.buildOrthogonalGraph(points, [obstacle]);
            expect(graph.edges.a).toEqual([]);
        });
    });

    describe('calculateSoftObstaclePenalty', () => {
        test('returns 0 when there are no soft obstacles', () => {
            expect(renderer.calculateSoftObstaclePenalty({ x: 0, y: 0 }, { x: 10, y: 0 }, [])).toBe(0);
        });

        test('penalizes a segment running through a soft obstacle interior', () => {
            const soft = { x1: 0, y1: -10, x2: 100, y2: 10, boundaryBand: 5, borderWeight: 100, interiorWeight: 50 };
            // Vertical segment at x=50 (well inside [0,100], outside the border band) spanning the full y-overlap.
            const penalty = renderer.calculateSoftObstaclePenalty({ x: 50, y: -5 }, { x: 50, y: 5 }, [soft]);
            expect(penalty).toBe(50);
        });

        test('penalizes more heavily near the soft-obstacle border than far away', () => {
            const soft = { x1: 0, y1: 0, x2: 100, y2: 100, boundaryBand: 20, borderWeight: 100, interiorWeight: 0 };
            const near = renderer.calculateSoftObstaclePenalty({ x: -5, y: 10 }, { x: -5, y: 90 }, [soft]);
            const far = renderer.calculateSoftObstaclePenalty({ x: -50, y: 10 }, { x: -50, y: 90 }, [soft]);
            expect(near).toBeGreaterThan(far);
        });
    });

    describe('calculatePathCost', () => {
        test('returns Infinity for fewer than 2 points', () => {
            expect(renderer.calculatePathCost([{ x: 0, y: 0 }], [])).toBe(Infinity);
        });

        test('sums Manhattan distance across the polyline', () => {
            const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }];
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
            const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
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
            const points = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }];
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
});
