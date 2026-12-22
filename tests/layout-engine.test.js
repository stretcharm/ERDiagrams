// Test Suite for Layout Engine

import {
    LayoutEngine,
    alignPositions,
    distributePositions,
    tablesInBox,
} from '../js/layout-engine.js';

describe('LayoutEngine', () => {
    let engine;

    beforeEach(() => {
        engine = new LayoutEngine();
    });

    describe('_assignSugiyamaLayers', () => {
        test('assigns increasing layers along an acyclic FK chain', () => {
            // orders.user_id -> users (FK owner is placed before its target)
            const tableNames = ['orders', 'users'];
            const edges = [{ from: 'orders', to: 'users' }];

            const layers = engine._assignSugiyamaLayers(tableNames, edges);

            expect(layers[0]).toEqual(['orders']);
            expect(layers[1]).toEqual(['users']);
        });

        test('places independent tables in the same layer', () => {
            const tableNames = ['a', 'b', 'c'];
            const layers = engine._assignSugiyamaLayers(tableNames, []);

            expect(layers).toHaveLength(1);
            expect(layers[0].sort()).toEqual(['a', 'b', 'c']);
        });

        test('terminates and accounts for every node when the FK graph is cyclic', () => {
            const tableNames = ['a', 'b'];
            const edges = [
                { from: 'a', to: 'b' },
                { from: 'b', to: 'a' },
            ];

            const layers = engine._assignSugiyamaLayers(tableNames, edges);
            const allNodes = layers.flat();

            expect(allNodes.sort()).toEqual(['a', 'b']);
            expect(layers.length).toBeGreaterThan(0);
        });

        test('handles a longer chain with correct layer depth', () => {
            const tableNames = ['a', 'b', 'c'];
            const edges = [
                { from: 'a', to: 'b' },
                { from: 'b', to: 'c' },
            ];

            const layers = engine._assignSugiyamaLayers(tableNames, edges);

            expect(layers[0]).toEqual(['a']);
            expect(layers[1]).toEqual(['b']);
            expect(layers[2]).toEqual(['c']);
        });
    });

    describe('_minimizeCrossings', () => {
        test('orders a layer to match the barycentre of its connected predecessors', () => {
            const layers = [
                ['a', 'b'],
                ['y', 'x'],
            ];
            const edges = [
                { from: 'a', to: 'x' },
                { from: 'b', to: 'y' },
            ];

            engine._minimizeCrossings(layers, edges);

            expect(layers[1]).toEqual(['x', 'y']);
        });

        test('preserves the full set of nodes in every layer (pure reordering)', () => {
            const layers = [
                ['a', 'b', 'c'],
                ['x', 'y', 'z'],
            ];
            const edges = [
                { from: 'a', to: 'z' },
                { from: 'b', to: 'y' },
                { from: 'c', to: 'x' },
            ];

            engine._minimizeCrossings(layers, edges);

            expect(layers[0].slice().sort()).toEqual(['a', 'b', 'c']);
            expect(layers[1].slice().sort()).toEqual(['x', 'y', 'z']);
        });

        test('does not throw on a layer with no edges', () => {
            const layers = [['a', 'b']];
            expect(() => engine._minimizeCrossings(layers, [])).not.toThrow();
            expect(layers[0].slice().sort()).toEqual(['a', 'b']);
        });
    });

    describe('pushLayersDown', () => {
        test('moves lower layers down for a taller table without changing x', () => {
            const tablesData = {};
            ['a', 'b', 'c', 'd', 'e'].forEach(n => {
                tablesData[n] = { columns: [] };
            });
            const h = engine.getTableDimensions('a', tablesData.a).height;
            const w = engine.getTableDimensions('a', tablesData.a).width;
            engine.cacheTableDimensions('a', { width: w, height: h + 80 });
            const positions = {
                a: { x: 0, y: 0 },
                b: { x: 500, y: 0 },
                c: { x: 0, y: h + 60 },
                d: { x: 500, y: h + 60 },
                e: { x: 0, y: 2 * (h + 60) },
            };
            const before = JSON.parse(JSON.stringify(positions));

            engine.pushLayersDown(positions, tablesData);

            Object.keys(positions).forEach(n => expect(positions[n].x).toBe(before[n].x));
            expect(positions.a.y).toBe(0);
            expect(positions.b.y).toBe(0);
            expect(positions.c.y).toBeGreaterThan(before.c.y);
            expect(positions.d.y).toBe(positions.c.y);
            expect(positions.e.y).toBeGreaterThan(before.e.y);
            expect(positions.c.y).toBeGreaterThanOrEqual(h + 80);
            ['a', 'c', 'e'].forEach((n, i, arr) => {
                if (i === 0) return;
                const p = arr[i - 1];
                expect(positions[n].y).toBeGreaterThanOrEqual(
                    positions[p].y + engine.getTableDimensions(p, tablesData[p]).height
                );
            });
        });

        test('leaves non-overlapping layers untouched', () => {
            const tablesData = { a: { columns: [] }, b: { columns: [] } };
            const positions = { a: { x: 0, y: 0 }, b: { x: 0, y: 5000 } };
            engine.pushLayersDown(positions, tablesData);
            expect(positions.b.y).toBe(5000);
        });
    });

    describe('resolveCollisions', () => {
        test('separates two tables placed at the exact same position', () => {
            const positions = {
                a: { x: 100, y: 100 },
                b: { x: 100, y: 100 },
            };
            const tablesData = { a: { columns: [] }, b: { columns: [] } };

            const resolved = engine.resolveCollisions(positions, tablesData);

            expect(
                engine.checkCollision(
                    resolved.a,
                    engine.getTableDimensions('a', tablesData.a),
                    resolved.b,
                    engine.getTableDimensions('b', tablesData.b)
                )
            ).toBe(false);
        });

        test('resolves ~500 clustered tables with no remaining overlaps', () => {
            const positions = {};
            const tablesData = {};
            let seed = 42;
            const rand = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
            for (let i = 0; i < 500; i++) {
                positions[`t${i}`] = { x: 100 + rand() * 9000, y: 100 + rand() * 9000 };
                tablesData[`t${i}`] = { columns: [] };
            }

            const resolved = engine.resolveCollisions(positions, tablesData);

            const names = Object.keys(resolved);
            let overlaps = 0;
            for (let i = 0; i < names.length; i++) {
                for (let j = i + 1; j < names.length; j++) {
                    if (
                        engine.checkCollision(
                            resolved[names[i]],
                            engine.getTableDimensions(names[i], tablesData[names[i]]),
                            resolved[names[j]],
                            engine.getTableDimensions(names[j], tablesData[names[j]])
                        )
                    )
                        overlaps++;
                }
            }
            expect(overlaps).toBe(0);
        });

        test('maxPasses caps the number of separation passes', () => {
            const positions = { a: { x: 100, y: 100 }, b: { x: 100, y: 100 } };
            const tablesData = { a: { columns: [] }, b: { columns: [] } };

            engine.resolveCollisions(positions, tablesData, { maxPasses: 0 });

            expect(positions.a).toEqual({ x: 100, y: 100 });
        });

        test('leaves already-separated tables untouched', () => {
            const positions = {
                a: { x: 0, y: 0 },
                b: { x: 5000, y: 5000 },
            };
            const tablesData = { a: { columns: [] }, b: { columns: [] } };

            const resolved = engine.resolveCollisions(positions, tablesData);

            expect(resolved.a).toEqual({ x: 0, y: 0 });
            expect(resolved.b).toEqual({ x: 5000, y: 5000 });
        });

        test('returns positions unchanged for a single table', () => {
            const positions = { a: { x: 10, y: 10 } };
            const resolved = engine.resolveCollisions(positions, { a: { columns: [] } });
            expect(resolved.a).toEqual({ x: 10, y: 10 });
        });

        test('converges to a non-overlapping layout for a cluster of overlapping tables', () => {
            const positions = {};
            const tablesData = {};
            for (let i = 0; i < 12; i++) {
                positions[`t${i}`] = { x: 100, y: 100 };
                tablesData[`t${i}`] = { columns: [] };
            }

            const resolved = engine.resolveCollisions(positions, tablesData);
            const names = Object.keys(resolved);

            for (let i = 0; i < names.length; i++) {
                for (let j = i + 1; j < names.length; j++) {
                    const dim = engine.getTableDimensions(names[i], tablesData[names[i]]);
                    const dim2 = engine.getTableDimensions(names[j], tablesData[names[j]]);
                    expect(
                        engine.checkCollision(resolved[names[i]], dim, resolved[names[j]], dim2)
                    ).toBe(false);
                }
            }
        });

        test('with axis "x", never moves either table on the Y axis (preserves hierarchical layers)', () => {
            const positions = {
                a: { x: 0, y: 100 },
                b: { x: 10, y: 100 },
            };
            const tablesData = { a: { columns: [] }, b: { columns: [] } };

            const resolved = engine.resolveCollisions(positions, tablesData, { axis: 'x' });

            expect(resolved.a.y).toBe(100);
            expect(resolved.b.y).toBe(100);
            expect(
                engine.checkCollision(
                    resolved.a,
                    engine.getTableDimensions('a', tablesData.a),
                    resolved.b,
                    engine.getTableDimensions('b', tablesData.b)
                )
            ).toBe(false);
        });

        test('with groupOf, leaves cross-group overlap untouched', () => {
            const positions = {
                a: { x: 0, y: 0 },
                b: { x: 5, y: 0 },
                c: { x: 5, y: 0 },
            };
            const tablesData = { a: { columns: [] }, b: { columns: [] }, c: { columns: [] } };
            const groupOf = { a: 'g1', b: 'g1', c: 'g2' };

            const resolved = engine.resolveCollisions(positions, tablesData, { groupOf });

            // c (different group) is untouched even though it overlaps a and b
            expect(resolved.c).toEqual({ x: 5, y: 0 });
            // a/b (same group) are separated from each other
            expect(
                engine.checkCollision(
                    resolved.a,
                    engine.getTableDimensions('a', tablesData.a),
                    resolved.b,
                    engine.getTableDimensions('b', tablesData.b)
                )
            ).toBe(false);
        });
    });

    describe('_resolveGroupBoxOverlaps', () => {
        test('shifts whole groups apart until their boxes no longer overlap', () => {
            const positions = {
                a: { x: 0, y: 0 },
                b: { x: 50, y: 0 },
            };
            const tablesData = { a: { columns: [] }, b: { columns: [] } };
            const groupMembers = { g1: ['a'], g2: ['b'] };

            engine._resolveGroupBoxOverlaps(positions, tablesData, groupMembers);

            const box1 = engine._computeGroupBox(['a'], positions, tablesData);
            const box2 = engine._computeGroupBox(['b'], positions, tablesData);
            const noOverlap =
                box1.x + box1.width <= box2.x ||
                box2.x + box2.width <= box1.x ||
                box1.y + box1.height <= box2.y ||
                box2.y + box2.height <= box1.y;
            expect(noOverlap).toBe(true);
        });

        test('pushes only the overlapping ungrouped table out of a group box; group stays put (#90)', () => {
            const tablesData = Object.fromEntries(
                ['a1', 'a2', 'u1', 'far'].map(n => [n, { columns: [] }])
            );
            const positions = {
                a1: { x: 600, y: 300 },
                a2: { x: 910, y: 300 },
                u1: { x: 1100, y: 300 },
                far: { x: 50, y: 300 },
            };
            const before = JSON.parse(JSON.stringify(positions));
            const groupMembers = { g1: ['a1', 'a2'] };

            engine._pushUngroupedOutOfGroups(positions, tablesData, groupMembers, ['u1', 'far']);

            const box = engine._computeGroupBox(['a1', 'a2'], positions, tablesData);
            const u = engine._computeGroupBox(['u1'], positions, tablesData, 0);
            expect(
                u.x >= box.x + box.width ||
                    u.x + u.width <= box.x ||
                    u.y >= box.y + box.height ||
                    u.y + u.height <= box.y
            ).toBe(true);
            expect(positions.u1).not.toEqual(before.u1);
            expect(positions.a1).toEqual(before.a1);
            expect(positions.a2).toEqual(before.a2);
            expect(positions.far).toEqual(before.far);
        });

        test('ungroupedKey avoids a real group named "_ungrouped"', () => {
            expect(engine.ungroupedKey({ g1: {} })).toBe('_ungrouped');
            expect(engine.ungroupedKey({ _ungrouped: {} })).toBe('_ungrouped_');
        });

        test('translates a group rigidly at the canvas edge so members never stack (#84)', () => {
            const tablesData = Object.fromEntries(
                ['a1', 'a2', 'b1', 'b2'].map(n => [n, { columns: [] }])
            );
            const positions = {
                a1: { x: 50, y: 80 },
                a2: { x: 360, y: 80 },
                b1: { x: 600, y: 80 },
                b2: { x: 910, y: 80 },
            };
            const groupMembers = { g1: ['a1', 'a2'], g2: ['b1', 'b2'] };

            engine._resolveGroupBoxOverlaps(positions, tablesData, groupMembers);

            expect(positions.a2.x - positions.a1.x).toBeCloseTo(310);
            expect(positions.b2.x - positions.b1.x).toBeCloseTo(310);
            Object.values(positions).forEach(p => {
                expect(p.x).toBeGreaterThanOrEqual(40);
                expect(p.y).toBeGreaterThanOrEqual(40);
            });
            const names = Object.keys(positions);
            names.forEach((n1, i) =>
                names.slice(i + 1).forEach(n2 => {
                    const d1 = engine.getTableDimensions(n1, tablesData[n1]);
                    const d2 = engine.getTableDimensions(n2, tablesData[n2]);
                    const separated =
                        positions[n1].x + d1.width <= positions[n2].x ||
                        positions[n2].x + d2.width <= positions[n1].x ||
                        positions[n1].y + d1.height <= positions[n2].y ||
                        positions[n2].y + d2.height <= positions[n1].y;
                    expect(separated).toBe(true);
                })
            );
        });
    });

    describe('getTableDimensions', () => {
        test('caches dimensions after the first calculation', () => {
            const tableData = { columns: [{ name: 'id', type: 'INTEGER' }] };
            const first = engine.getTableDimensions('users', tableData);
            const second = engine.getTableDimensions('users', { columns: [] });

            expect(second).toBe(first);
        });

        test('grows height with more visible columns', () => {
            const small = engine.getTableDimensions('small', { columns: [{ name: 'id' }] });
            const big = engine.getTableDimensions('big', {
                columns: Array.from({ length: 8 }, (_, i) => ({ name: `col${i}` })),
            });

            expect(big.height).toBeGreaterThan(small.height);
        });
    });

    describe('getVisibleColumnsForLayout', () => {
        test('returns all columns by default', () => {
            const tableData = { columns: [{ name: 'id', primary_key: true }, { name: 'name' }] };
            expect(engine.getVisibleColumnsForLayout(tableData)).toHaveLength(2);
        });

        test('filters to primary/foreign keys when global mode is key-ref-only', () => {
            engine.setRenderSettings({ columnDisplayMode: 'key-ref-only' });
            const tableData = {
                columns: [
                    { name: 'id', primary_key: true },
                    { name: 'name' },
                    { name: 'user_id', foreign_key: { table: 'users' } },
                ],
            };

            const visible = engine.getVisibleColumnsForLayout(tableData);
            expect(visible.map(c => c.name)).toEqual(['id', 'user_id']);
        });

        test('key-ref-only keeps columns of a table-level composite FK (#173)', () => {
            engine.setRenderSettings({ columnDisplayMode: 'key-ref-only' });
            const tableData = {
                columns: [
                    { name: 'id', primary_key: true },
                    { name: 'a' },
                    { name: 'b' },
                    { name: 'c' },
                ],
                foreign_keys: [
                    { columns: ['a', 'b'], references: { table: 't', columns: ['x', 'y'] } },
                ],
            };

            const visible = engine.getVisibleColumnsForLayout(tableData);
            expect(visible.map(c => c.name)).toEqual(['id', 'a', 'b']);
        });

        test('per-table view.column_mode overrides the global setting', () => {
            engine.setRenderSettings({ columnDisplayMode: 'all' });
            const tableData = {
                view: { column_mode: 'key-ref-only' },
                columns: [{ name: 'id', primary_key: true }, { name: 'name' }],
            };

            expect(engine.getVisibleColumnsForLayout(tableData).map(c => c.name)).toEqual(['id']);
        });

        test('per-table view.max_visible_columns overrides the global limit', () => {
            engine.setRenderSettings({ maxVisibleColumns: 10 });
            const tableData = {
                view: { max_visible_columns: 2 },
                columns: [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
            };

            expect(engine.getVisibleColumnsForLayout(tableData)).toHaveLength(2);
        });
    });

    describe('isTableDetailedForLayout', () => {
        test('respects table-level view.detail_mode override of "simple"', () => {
            engine.setRenderSettings({ isDetailedView: true });
            expect(engine.isTableDetailedForLayout({ view: { detail_mode: 'simple' } })).toBe(
                false
            );
        });

        test('respects table-level view.detail_mode override of "detailed"', () => {
            engine.setRenderSettings({ isDetailedView: false });
            expect(engine.isTableDetailedForLayout({ view: { detail_mode: 'detailed' } })).toBe(
                true
            );
        });

        test('falls back to global setting when detail_mode is "auto"', () => {
            engine.setRenderSettings({ isDetailedView: false });
            expect(engine.isTableDetailedForLayout({ view: { detail_mode: 'auto' } })).toBe(false);
        });
    });

    describe('calculatePositions', () => {
        test('returns an empty object for no tables', () => {
            expect(engine.calculatePositions([], {}, {})).toEqual({});
        });

        test('places every table for a grid layout', () => {
            engine.setLayoutType('grid');
            const tableNames = ['a', 'b', 'c', 'd'];
            const tablesData = Object.fromEntries(tableNames.map(n => [n, { columns: [] }]));

            const positions = engine.calculatePositions(tableNames, tablesData, {});
            expect(Object.keys(positions).sort()).toEqual(tableNames.sort());
        });

        test('places every table for a hierarchical layout with FK edges', () => {
            engine.setLayoutType('hierarchical');
            const tablesData = {
                orders: { columns: [{ name: 'user_id', foreign_key: { table: 'users' } }] },
                users: { columns: [] },
            };

            const positions = engine.calculatePositions(['orders', 'users'], tablesData, {});
            expect(positions.orders.y).toBeLessThan(positions.users.y);
        });

        test('places every table for a circular layout', () => {
            engine.setLayoutType('circular');
            const tableNames = ['a', 'b', 'c'];
            const tablesData = Object.fromEntries(tableNames.map(n => [n, { columns: [] }]));

            const positions = engine.calculatePositions(tableNames, tablesData, {});
            expect(Object.keys(positions).sort()).toEqual(tableNames);
        });

        describe('circular layout sizing and ordering', () => {
            const makeTables = n => {
                const names = Array.from({ length: n }, (_, i) => `t${i}`);
                const data = Object.fromEntries(names.map(name => [name, { columns: [] }]));
                return { names, data };
            };
            const anyOverlap = (names, positions, data) => {
                for (let i = 0; i < names.length; i++) {
                    for (let j = i + 1; j < names.length; j++) {
                        const pa = positions[names[i]];
                        const pb = positions[names[j]];
                        const da = engine.getTableDimensions(names[i], data[names[i]]);
                        const db = engine.getTableDimensions(names[j], data[names[j]]);
                        if (
                            pa.x < pb.x + db.width &&
                            pb.x < pa.x + da.width &&
                            pa.y < pb.y + db.height &&
                            pb.y < pa.y + da.height
                        ) {
                            return true;
                        }
                    }
                }
                return false;
            };

            test('100 tables stay far smaller than the old count * 80 radius and do not overlap', () => {
                engine.setLayoutType('circular');
                const { names, data } = makeTables(100);
                const positions = engine.calculatePositions(names, data, {});

                const xs = names.map(n => positions[n].x);
                const extent = Math.max(...xs) - Math.min(...xs);
                // Old layout: diameter 2 * 100 * 80 = 16000
                expect(extent).toBeLessThan(16000 * 0.6);
                expect(anyOverlap(names, positions, data)).toBe(false);
            });

            test('20 tables on a single ring do not overlap', () => {
                engine.setLayoutType('circular');
                const { names, data } = makeTables(20);
                const positions = engine.calculatePositions(names, data, {});
                expect(anyOverlap(names, positions, data)).toBe(false);
            });

            test('puts the highest-degree hub on the innermost ring', () => {
                engine.setLayoutType('circular');
                const { names, data } = makeTables(40);
                names.slice(0, 39).forEach(n => {
                    data[n].columns.push({ name: 'hub_id', foreign_key: { table: 't39' } });
                });
                const positions = engine.calculatePositions(names, data, {});
                const centre = n => {
                    const d = engine.getTableDimensions(n, data[n]);
                    return [positions[n].x + d.width / 2, positions[n].y + d.height / 2];
                };
                const xs = names.map(n => centre(n)[0]);
                const ys = names.map(n => centre(n)[1]);
                const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
                const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
                const radius = n => Math.hypot(centre(n)[0] - cx, centre(n)[1] - cy);
                const others = names.filter(n => n !== 't39');
                expect(radius('t39')).toBeLessThanOrEqual(Math.min(...others.map(radius)) + 1e-6);
            });

            test('orders FK-connected tables adjacently', () => {
                const names = ['a1', 'b1', 'a2', 'b2', 'a3', 'b3'];
                const data = Object.fromEntries(names.map(n => [n, { columns: [] }]));
                data.a2.columns.push({ name: 'x', foreign_key: { table: 'a1' } });
                data.a3.columns.push({ name: 'x', foreign_key: { table: 'a2' } });
                data.b2.columns.push({ name: 'x', foreign_key: { table: 'b1' } });
                data.b3.columns.push({ name: 'x', foreign_key: { table: 'b2' } });

                const adjacency = engine._buildAdjacency(names, data);
                const ordered = engine._orderByConnectivity(names, adjacency);
                expect(ordered).toHaveLength(6);
                [
                    ['a1', 'a2'],
                    ['a2', 'a3'],
                    ['b1', 'b2'],
                    ['b2', 'b3'],
                ].forEach(([p, q]) => {
                    expect(Math.abs(ordered.indexOf(p) - ordered.indexOf(q))).toBe(1);
                });
            });
        });

        test('routes grouped tables through calculateGroupedPositions when groups are present', () => {
            const tableNames = ['a', 'b', 'c'];
            const tablesData = Object.fromEntries(tableNames.map(n => [n, { columns: [] }]));
            const groups = { g1: { tables: ['a', 'b'] } };

            const positions = engine.calculatePositions(tableNames, tablesData, groups);
            expect(Object.keys(positions).sort()).toEqual(tableNames);
        });
    });

    describe('calculateGroupedPositions', () => {
        test('positions tables from every group plus any ungrouped tables', () => {
            const tableNames = ['a', 'b', 'c', 'd'];
            const tablesData = Object.fromEntries(tableNames.map(n => [n, { columns: [] }]));
            const groups = {
                g1: { tables: ['a', 'b'] },
                g2: { tables: ['c'] },
            };

            const positions = engine.calculateGroupedPositions(tableNames, tablesData, groups);
            expect(Object.keys(positions).sort()).toEqual(tableNames);
        });

        test('a table listed in two groups is laid out once, in the first group (#85)', () => {
            const tableNames = ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'shared'];
            const tablesData = Object.fromEntries(tableNames.map(n => [n, { columns: [] }]));
            const shareBoth = {
                A: { tables: ['a1', 'a2', 'a3', 'a4', 'shared'] },
                B: { tables: ['b1', 'b2', 'shared'] },
            };
            const shareOnce = {
                A: { tables: ['a1', 'a2', 'a3', 'a4', 'shared'] },
                B: { tables: ['b1', 'b2'] },
            };

            const both = engine.calculateGroupedPositions(tableNames, tablesData, shareBoth);
            const once = engine.calculateGroupedPositions(tableNames, tablesData, shareOnce);

            // Same layout as when the duplicate membership is absent: no runaway separation
            expect(both).toEqual(once);

            // Group A is packed with no hole: shared occupies a slot, no two tables coincide
            const spots = tableNames.map(n => `${both[n].x},${both[n].y}`);
            expect(new Set(spots).size).toBe(tableNames.length);
        });

        test('handles more than 8 groups (square grid branch)', () => {
            const tableNames = Array.from({ length: 9 }, (_, i) => `t${i}`);
            const tablesData = Object.fromEntries(tableNames.map(n => [n, { columns: [] }]));
            const groups = Object.fromEntries(tableNames.map(n => [`g_${n}`, { tables: [n] }]));

            const positions = engine.calculateGroupedPositions(tableNames, tablesData, groups);
            expect(Object.keys(positions).sort()).toEqual(tableNames.sort());
        });

        test('handles 5-8 groups (0.66 width branch)', () => {
            const tableNames = Array.from({ length: 6 }, (_, i) => `t${i}`);
            const tablesData = Object.fromEntries(tableNames.map(n => [n, { columns: [] }]));
            const groups = Object.fromEntries(tableNames.map(n => [`g_${n}`, { tables: [n] }]));

            const positions = engine.calculateGroupedPositions(tableNames, tablesData, groups);
            expect(Object.keys(positions).sort()).toEqual(tableNames.sort());
        });
    });

    describe('_connectedComponents', () => {
        test('splits an unconnected graph into separate components', () => {
            const components = engine._connectedComponents(
                ['a', 'b', 'c', 'd'],
                [
                    { from: 'a', to: 'b' },
                    { from: 'c', to: 'd' },
                ]
            );

            const sorted = components.map(c => c.slice().sort()).sort();
            expect(sorted).toEqual([
                ['a', 'b'],
                ['c', 'd'],
            ]);
        });

        test('treats edge direction as irrelevant for connectivity', () => {
            const components = engine._connectedComponents(['a', 'b'], [{ from: 'b', to: 'a' }]);
            expect(components).toHaveLength(1);
        });
    });

    describe('composite foreign keys (#173)', () => {
        const tablesData = {
            parent: { columns: [{ name: 'x' }, { name: 'y' }] },
            child: {
                columns: [
                    { name: 'x' },
                    { name: 'y' },
                    { name: 'o_id', foreign_key: { table: 'other' } },
                ],
                foreign_keys: [
                    { columns: ['x', 'y'], references: { table: 'parent', columns: ['x', 'y'] } },
                ],
            },
            other: { columns: [{ name: 'id' }] },
        };

        test('a table-level composite FK yields one edge to its target', () => {
            expect(engine._extractFkEdges(['parent', 'child', 'other'], tablesData)).toEqual([
                { from: 'child', to: 'other' },
                { from: 'child', to: 'parent' },
            ]);
        });

        test('a composite FK counts as a cross-group connection', () => {
            const groupedTables = { g1: ['child'], g2: ['other'], g3: ['parent'], g4: [] };
            const onlyComposite = {
                ...tablesData,
                child: { ...tablesData.child, columns: [{ name: 'x' }, { name: 'y' }] },
            };
            const ordered = engine._sortGroupsByConnectivity(groupedTables, onlyComposite);
            expect(Math.abs(ordered.indexOf('g1') - ordered.indexOf('g3'))).toBe(1);
        });
    });

    describe('_insertDummyNodes', () => {
        test('splits an edge spanning three layers into a dummy chain', () => {
            const layers = [['a'], ['b'], ['c']];
            const edges = [
                { from: 'a', to: 'b' },
                { from: 'b', to: 'c' },
                { from: 'a', to: 'c' },
            ];

            const {
                layers: result,
                segments,
                dummyNodes,
            } = engine._insertDummyNodes(layers, edges);

            expect(dummyNodes.size).toBe(1);
            const dummy = [...dummyNodes][0];
            expect(result[1]).toContain(dummy);
            // Every segment connects adjacent layers only
            const layerOf = new Map();
            result.forEach((layer, i) => layer.forEach(n => layerOf.set(n, i)));
            segments.forEach(({ from, to }) => {
                expect(layerOf.get(to) - layerOf.get(from)).toBe(1);
            });
        });

        test('excludes back-edges from the layered segments', () => {
            const layers = [['a'], ['b']];
            const edges = [
                { from: 'a', to: 'b' },
                { from: 'b', to: 'a' },
            ];

            const { segments, dummyNodes } = engine._insertDummyNodes(layers, edges);
            expect(dummyNodes.size).toBe(0);
            expect(segments).toEqual([{ from: 'a', to: 'b' }]);
        });
    });

    describe('_balanceLayers', () => {
        const layerIndex = layers => {
            const layerOf = new Map();
            layers.forEach((layer, i) => layer.forEach(n => layerOf.set(n, i)));
            return layerOf;
        };

        test('returns the layering unchanged when no layer exceeds the limit', () => {
            const layers = [['a', 'b'], ['c']];
            const edges = [
                { from: 'a', to: 'c' },
                { from: 'b', to: 'c' },
            ];
            expect(engine._balanceLayers(layers, edges, 4)).toBe(layers);
        });

        test('splits an oversized fan-in layer while keeping every edge pointing down', () => {
            const sources = Array.from({ length: 20 }, (_, i) => `s${i}`);
            const layers = [sources, ['hub']];
            const edges = sources.map(s => ({ from: s, to: 'hub' }));

            const balanced = engine._balanceLayers(layers, edges, 6);
            const layerOf = layerIndex(balanced);

            expect(balanced.flat().sort()).toEqual([...sources, 'hub'].sort());
            balanced.forEach(layer => expect(layer.length).toBeLessThanOrEqual(6));
            expect(layerOf.get('hub')).toBe(balanced.length - 1);
            edges.forEach(({ from, to }) => {
                expect(layerOf.get(from)).toBeLessThan(layerOf.get(to));
            });
        });

        test('overflows free source tables before nodes tied to the layer above', () => {
            // c sits right under its predecessor p; the s* tables have no
            // predecessors, so one of them moves up instead of c (and t)
            const layers = [['p'], ['c', 's1', 's2', 's3', 's4'], ['t']];
            const edges = [
                { from: 'p', to: 'c' },
                { from: 'c', to: 't' },
                ...['s1', 's2', 's3', 's4'].map(s => ({ from: s, to: 't' })),
            ];

            const balanced = engine._balanceLayers(layers, edges, 4);
            const layerOf = layerIndex(balanced);

            expect(balanced).toHaveLength(3);
            expect(layerOf.get('c') - layerOf.get('p')).toBe(1);
            expect(layerOf.get('t') - layerOf.get('c')).toBe(1);
        });
    });

    describe('_transposeLayers', () => {
        test('swaps adjacent nodes when that removes a crossing', () => {
            const layers = [
                ['a', 'b'],
                ['x', 'y'],
            ];
            const segments = [
                { from: 'a', to: 'y' },
                { from: 'b', to: 'x' },
            ];

            engine._transposeLayers(layers, segments);

            const pos = new Map();
            layers.forEach(layer => layer.forEach((n, i) => pos.set(n, i)));
            const crossed = (pos.get('a') - pos.get('b')) * (pos.get('y') - pos.get('x')) < 0;
            expect(crossed).toBe(false);
        });
    });

    describe('_alignLayerToNeighbors', () => {
        test('pulls a node toward the median of its neighbours, ignoring an outlier', () => {
            const center = new Map([
                ['a', 0],
                ['b', 100],
                ['c', 5000],
                ['n', 0],
            ]);
            const nbrs = new Map([['n', ['a', 'b', 'c']]]);

            engine._alignLayerToNeighbors(['n'], center, nbrs, () => 0);
            expect(center.get('n')).toBe(100);
        });

        test('keeps order and minimum separation when neighbours pull nodes together', () => {
            const center = new Map([
                ['p', 500],
                ['n1', 0],
                ['n2', 10],
            ]);
            const nbrs = new Map([
                ['n1', ['p']],
                ['n2', ['p']],
            ]);

            engine._alignLayerToNeighbors(['n1', 'n2'], center, nbrs, () => 300);
            expect(center.get('n2') - center.get('n1')).toBeCloseTo(300);
            // The pair stays centred on the shared neighbour
            expect((center.get('n1') + center.get('n2')) / 2).toBeCloseTo(500);
        });
    });

    describe('_tightenLayers', () => {
        test('pulls a source down next to its only successor', () => {
            // a -> c (layers 0 and 2), b -> ... keeps c at layer 2
            const layers = [['a', 'b'], ['x'], ['c']];
            const edges = [
                { from: 'a', to: 'c' },
                { from: 'b', to: 'x' },
                { from: 'x', to: 'c' },
            ];

            const tightened = engine._tightenLayers(layers, edges);
            const layerOf = new Map();
            tightened.forEach((layer, i) => layer.forEach(n => layerOf.set(n, i)));

            expect(layerOf.get('c') - layerOf.get('a')).toBe(1);
        });
    });

    describe('calculateHierarchicalLayout', () => {
        test('lays out disconnected components without interleaving them', () => {
            engine.setLayoutType('hierarchical');
            const tablesData = {
                a1: { columns: [{ name: 'fk', foreign_key: { table: 'a2' } }] },
                a2: { columns: [] },
                b1: { columns: [{ name: 'fk', foreign_key: { table: 'b2' } }] },
                b2: { columns: [] },
            };

            const positions = engine.calculateHierarchicalLayout(
                ['a1', 'a2', 'b1', 'b2'],
                tablesData
            );

            // Component blocks must not overlap horizontally or vertically:
            // each component occupies its own x-range or y-range
            const compA = [positions.a1, positions.a2];
            const compB = [positions.b1, positions.b2];
            const aMaxX = Math.max(...compA.map(p => p.x));
            const bMinX = Math.min(...compB.map(p => p.x));
            const aMaxY = Math.max(...compA.map(p => p.y));
            const bMinY = Math.min(...compB.map(p => p.y));
            expect(bMinX > aMaxX || bMinY > aMaxY || aMaxX > Math.max(...compB.map(p => p.x))).toBe(
                true
            );
        });

        test('places a child above its parent along the FK direction', () => {
            engine.setLayoutType('hierarchical');
            const tablesData = {
                orders: { columns: [{ name: 'user_id', foreign_key: { table: 'users' } }] },
                users: { columns: [] },
            };

            const positions = engine.calculateHierarchicalLayout(['orders', 'users'], tablesData);
            expect(positions.orders.y).toBeLessThan(positions.users.y);
        });

        test('aligns a single child under its single parent', () => {
            engine.setLayoutType('hierarchical');
            const tablesData = {
                child: { columns: [{ name: 'p_id', foreign_key: { table: 'parent' } }] },
                parent: { columns: [] },
            };

            const positions = engine.calculateHierarchicalLayout(['child', 'parent'], tablesData);
            const dimChild = engine.getTableDimensions('child', tablesData.child);
            const dimParent = engine.getTableDimensions('parent', tablesData.parent);
            const childCenter = positions.child.x + dimChild.width / 2;
            const parentCenter = positions.parent.x + dimParent.width / 2;

            expect(Math.abs(childCenter - parentCenter)).toBeLessThan(1);
        });

        test('does not wrap layers whose real tables fit just because long edges add dummy nodes (#86)', () => {
            engine.setLayoutType('hierarchical');
            // Two chains (c1..c8, d1..d8) plus 7 sources that FK both chain heads
            // and c8. The c8 edges span 8 layers, adding 7 dummy nodes to each
            // middle layer, which used to push them past maxPerRow.
            const tablesData = {};
            ['c', 'd'].forEach(prefix => {
                for (let i = 1; i <= 8; i++) {
                    tablesData[`${prefix}${i}`] = {
                        columns:
                            i < 8
                                ? [{ name: 'next', foreign_key: { table: `${prefix}${i + 1}` } }]
                                : [],
                    };
                }
            });
            for (let i = 0; i < 7; i++) {
                tablesData[`x${i}`] = {
                    columns: [
                        { name: 'a', foreign_key: { table: 'c1' } },
                        { name: 'b', foreign_key: { table: 'd1' } },
                        { name: 'c', foreign_key: { table: 'c8' } },
                    ],
                };
            }
            const names = Object.keys(tablesData);

            const positions = engine.calculateHierarchicalLayout(names, tablesData);

            // 9 layers (sources + 8 chain levels), each fits on one row
            const rows = new Set(names.map(n => positions[n].y));
            expect(rows.size).toBe(9);

            // No overlapping tables
            for (let i = 0; i < names.length; i++) {
                for (let j = i + 1; j < names.length; j++) {
                    const a = positions[names[i]];
                    const b = positions[names[j]];
                    const da = engine.getTableDimensions(names[i], tablesData[names[i]]);
                    const db = engine.getTableDimensions(names[j], tablesData[names[j]]);
                    const overlap =
                        a.x < b.x + db.width &&
                        b.x < a.x + da.width &&
                        a.y < b.y + db.height &&
                        b.y < a.y + da.height;
                    expect(overlap).toBe(false);
                }
            }
        });

        test('aligns a hub above a balanced fan-in split over several layers', () => {
            // 12 children overflow one layer (maxPerLayer is derived from
            // sqrt(tableCount)+2, well under 12), so they spread over layers.
            engine.setLayoutType('hierarchical');
            const childNames = Array.from({ length: 12 }, (_, i) => `child${i}`);
            const tablesData = {
                hub: { columns: [] },
                ...Object.fromEntries(
                    childNames.map(name => [
                        name,
                        { columns: [{ name: 'hub_id', foreign_key: { table: 'hub' } }] },
                    ])
                ),
            };

            const positions = engine.calculateHierarchicalLayout(
                ['hub', ...childNames],
                tablesData
            );
            const dimHub = engine.getTableDimensions('hub', tablesData.hub);
            const hubCenter = positions.hub.x + dimHub.width / 2;

            const childCenters = childNames.map(name => {
                const dim = engine.getTableDimensions(name, tablesData[name]);
                return positions[name].x + dim.width / 2;
            });
            const minChildCenter = Math.min(...childCenters);
            const maxChildCenter = Math.max(...childCenters);

            // The hub must align somewhere over the actual span of its
            // children, not off to the side of a stale single-row packing.
            expect(hubCenter).toBeGreaterThanOrEqual(minChildCenter - 1);
            expect(hubCenter).toBeLessThanOrEqual(maxChildCenter + 1);
        });
        test('splits long edges into dummy chains that never leak into positions', () => {
            engine.setLayoutType('hierarchical');
            const tablesData = {
                a: { columns: [{ name: 'b_id', foreign_key: { table: 'b' } }] },
                b: { columns: [{ name: 'c_id', foreign_key: { table: 'c' } }] },
                c: { columns: [{ name: 'd_id', foreign_key: { table: 'd' } }] },
                d: { columns: [] },
                // e is pulled down next to a; its d edge spans three layers
                e: {
                    columns: [
                        { name: 'b_id', foreign_key: { table: 'b' } },
                        { name: 'd_id', foreign_key: { table: 'd' } },
                    ],
                },
            };
            const spy = jest.spyOn(engine, '_insertDummyNodes');

            const positions = engine.calculateHierarchicalLayout(
                Object.keys(tablesData),
                tablesData
            );

            const { dummyNodes } = spy.mock.results[0].value;
            expect(dummyNodes.size).toBe(2);
            expect(Object.keys(positions).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
            spy.mockRestore();
        });

        test('keeps tables that share referencing rows together when long edges bundle', () => {
            // 19 rows reference both lk and head: the rows overflow into several
            // layers, so most edges become dummy chains split around the rows.
            engine.setLayoutType('hierarchical');
            const tablesData = { lk: { columns: [] }, head: { columns: [] } };
            const rows = Array.from({ length: 19 }, (_, i) => `row${i}`);
            rows.forEach(name => {
                tablesData[name] = {
                    columns: [
                        { name: 'lk_id', foreign_key: { table: 'lk' } },
                        { name: 'head_id', foreign_key: { table: 'head' } },
                    ],
                };
            });

            const positions = engine.calculateHierarchicalLayout(
                Object.keys(tablesData),
                tablesData
            );
            const centerX = name =>
                positions[name].x + engine.getTableDimensions(name, tablesData[name]).width / 2;
            const width = engine.getTableDimensions('lk', tablesData.lk).width;

            // lk and head sit side by side, under the middle of the rows
            expect(Math.abs(centerX('lk') - centerX('head'))).toBeLessThan(width * 2);
            const rowCenters = rows.map(centerX);
            const mid = (centerX('lk') + centerX('head')) / 2;
            expect(mid).toBeGreaterThan(Math.min(...rowCenters));
            expect(mid).toBeLessThan(Math.max(...rowCenters));
        });

        describe('100-table schema with FK chains, a fan-in and separate components (#36)', () => {
            const fk = table => ({ name: `${table}_id`, foreign_key: { table } });
            const tablesData = {};
            // Main component: 5 chains of 6, 2 lookups, 50 tables referencing a
            // lookup and a chain head (82 tables)
            for (let k = 0; k < 5; k++) {
                for (let i = 0; i < 6; i++) {
                    tablesData[`c${k}_${i}`] = { columns: i < 5 ? [fk(`c${k}_${i + 1}`)] : [] };
                }
            }
            tablesData.lk0 = { columns: [] };
            tablesData.lk1 = { columns: [] };
            for (let i = 0; i < 50; i++) {
                tablesData[`f${i}`] = { columns: [fk(`lk${i % 2}`), fk(`c${i % 5}_0`)] };
            }
            // Second component: a 12-table tree; plus 6 unrelated tables
            tablesData.r0 = { columns: [] };
            for (let i = 1; i <= 11; i++) {
                tablesData[`r${i}`] = { columns: [fk(`r${Math.floor((i - 1) / 3)}`)] };
            }
            for (let i = 0; i < 6; i++) tablesData[`iso${i}`] = { columns: [] };

            const names = Object.keys(tablesData);
            const mainNames = names.filter(n => /^(c|lk|f)/.test(n));
            const treeNames = names.filter(n => n.startsWith('r'));
            const fkEdges = names.flatMap(n =>
                tablesData[n].columns.map(col => ({ from: n, to: col.foreign_key.table }))
            );

            let positions;
            beforeEach(() => {
                engine.setLayoutType('hierarchical');
                positions = engine.calculatePositions(names, tablesData, {});
            });

            const box = list => {
                const rects = list.map(n => ({
                    ...positions[n],
                    ...engine.getTableDimensions(n, tablesData[n]),
                }));
                return {
                    x1: Math.min(...rects.map(r => r.x)),
                    y1: Math.min(...rects.map(r => r.y)),
                    x2: Math.max(...rects.map(r => r.x + r.width)),
                    y2: Math.max(...rects.map(r => r.y + r.height)),
                };
            };
            const boxesOverlap = (a, b) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
            const centerX = n =>
                positions[n].x + engine.getTableDimensions(n, tablesData[n]).width / 2;

            test('places all 100 tables without overlaps', () => {
                expect(names).toHaveLength(100);
                expect(Object.keys(positions).sort()).toEqual(names.slice().sort());
                const boxes = names.map(n => box([n]));
                for (let i = 0; i < boxes.length; i++) {
                    for (let j = i + 1; j < boxes.length; j++) {
                        expect(boxesOverlap(boxes[i], boxes[j])).toBe(false);
                    }
                }
            });

            test('places every FK owner above the table it references', () => {
                fkEdges.forEach(({ from, to }) => {
                    expect(positions[from].y).toBeLessThan(positions[to].y);
                });
            });

            test('balances layer widths instead of one 50-table layer', () => {
                const perRow = new Map();
                mainNames.forEach(n => {
                    perRow.set(positions[n].y, (perRow.get(positions[n].y) || 0) + 1);
                });
                const maxPerLayer = Math.ceil(Math.sqrt(mainNames.length)) + 2;
                expect(Math.max(...perRow.values())).toBeLessThanOrEqual(maxPerLayer);
            });

            test('keeps FK chains vertical and tree parents over their children', () => {
                for (let k = 0; k < 5; k++) {
                    for (let i = 0; i < 5; i++) {
                        const dx = centerX(`c${k}_${i}`) - centerX(`c${k}_${i + 1}`);
                        expect(Math.abs(dx)).toBeLessThan(1);
                    }
                }
                // r2's three children straddle it, so r2 sits right over r0
                expect(Math.abs(centerX('r2') - centerX('r0'))).toBeLessThan(1);
            });

            test('lays out separate components side by side without overlap', () => {
                const blocks = [
                    box(mainNames),
                    box(treeNames),
                    ...names.filter(n => n.startsWith('iso')).map(n => box([n])),
                ];
                for (let i = 0; i < blocks.length; i++) {
                    for (let j = i + 1; j < blocks.length; j++) {
                        expect(boxesOverlap(blocks[i], blocks[j])).toBe(false);
                    }
                }
            });
        });
    });

    describe('grouped layout honors the selected layout type (#35)', () => {
        const tablesData = {
            child: { columns: [{ name: 'p_id', foreign_key: { table: 'parent' } }] },
            parent: { columns: [] },
            other: { columns: [] },
        };
        const groups = {
            g1: { tables: ['child', 'parent'] },
            g2: { tables: ['other'] },
        };

        test('hierarchical layout layers tables inside a group by FK direction', () => {
            engine.setLayoutType('hierarchical');
            const positions = engine.calculatePositions(
                ['child', 'parent', 'other'],
                tablesData,
                groups
            );

            expect(positions.child.y).toBeLessThan(positions.parent.y);
        });

        test('grid layout still places every grouped table', () => {
            engine.setLayoutType('grid');
            const positions = engine.calculatePositions(
                ['child', 'parent', 'other'],
                tablesData,
                groups
            );
            expect(Object.keys(positions).sort()).toEqual(['child', 'other', 'parent']);
        });

        test('circular layout places every grouped table', () => {
            engine.setLayoutType('circular');
            const positions = engine.calculatePositions(
                ['child', 'parent', 'other'],
                tablesData,
                groups
            );
            expect(Object.keys(positions).sort()).toEqual(['child', 'other', 'parent']);
        });

        test('group super-node placement does not pollute the dimension cache', () => {
            engine.setLayoutType('hierarchical');
            engine.calculatePositions(['child', 'parent', 'other'], tablesData, groups);
            expect(engine.tableDimensions.has('g1')).toBe(false);
        });

        test('does not collide with a real group literally named "_ungrouped"', () => {
            const named = {
                child: { columns: [] },
                parent: { columns: [] },
                loose: { columns: [] },
            };
            const namedGroups = {
                _ungrouped: { tables: ['child', 'parent'] },
                // 'loose' has no group, so it becomes the synthetic ungrouped bucket
            };

            const positions = engine.calculateGroupedPositions(
                ['child', 'parent', 'loose'],
                named,
                namedGroups
            );
            expect(Object.keys(positions).sort()).toEqual(['child', 'loose', 'parent']);
        });
    });

    describe('_sortGroupsByConnectivity', () => {
        test('returns keys unchanged for two or fewer groups', () => {
            const groupedTables = { g1: ['a'], g2: ['b'] };
            expect(engine._sortGroupsByConnectivity(groupedTables, {})).toEqual(['g1', 'g2']);
        });

        test('orders three groups so the most-connected pair ends up adjacent', () => {
            const groupedTables = { g1: ['a'], g2: ['b'], g3: ['c'] };
            const tablesData = {
                a: { columns: [{ name: 'b_id', foreign_key: { table: 'b' } }] },
                b: { columns: [] },
                c: { columns: [] },
            };

            const ordered = engine._sortGroupsByConnectivity(groupedTables, tablesData);
            const distance = Math.abs(ordered.indexOf('g1') - ordered.indexOf('g2'));
            expect(distance).toBe(1);
        });
    });

    describe('calculateGroupBounds', () => {
        test('returns a zero-size box for an empty table list', () => {
            expect(engine.calculateGroupBounds([], {}, {})).toEqual({
                x: 0,
                y: 0,
                width: 0,
                height: 0,
            });
        });

        test('computes a padded bounding box around the given tables', () => {
            const positions = { a: { x: 0, y: 0 }, b: { x: 300, y: 200 } };
            const tablesData = { a: { columns: [] }, b: { columns: [] } };

            const bounds = engine.calculateGroupBounds(['a', 'b'], positions, tablesData);
            const dimB = engine.getTableDimensions('b', tablesData.b);

            expect(bounds.x).toBe(-55);
            expect(bounds.y).toBe(-55);
            expect(bounds.width).toBe(300 + dimB.width + 110);
            // sanity: the box must contain both table rectangles
            expect(bounds.x).toBeLessThanOrEqual(positions.a.x);
            expect(bounds.y).toBeLessThanOrEqual(positions.a.y);
            expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(positions.b.x + dimB.width);
            expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(positions.b.y + dimB.height);
        });
    });

    describe('checkCollision / separateTables', () => {
        test('checkCollision is false when tables are far apart', () => {
            const dim = { width: 280, height: 250 };
            expect(engine.checkCollision({ x: 0, y: 0 }, dim, { x: 5000, y: 5000 }, dim)).toBe(
                false
            );
        });

        test('separateTables is a no-op once the minimum gap is already satisfied', () => {
            const dim = { width: 100, height: 100 };
            const pos1 = { x: 0, y: 0 };
            const pos2 = { x: 1000, y: 0 };
            const out1 = { ...pos1 };
            const out2 = { ...pos2 };

            engine.separateTables('a', 'b', pos1, dim, pos2, dim, out1, out2);

            expect(out1).toEqual(pos1);
            expect(out2).toEqual(pos2);
        });
    });

    describe('optimizeLayout', () => {
        test('pulls related tables closer together without throwing', () => {
            const tablesData = {
                orders: { columns: [{ name: 'user_id', foreign_key: { table: 'users' } }] },
                users: { columns: [] },
            };
            const positions = {
                orders: { x: 50, y: 50 },
                users: { x: 2000, y: 2000 },
            };
            const relationships = [{ from: 'orders', to: 'users' }];

            const before = Math.hypot(
                positions.users.x - positions.orders.x,
                positions.users.y - positions.orders.y
            );
            const optimized = engine.optimizeLayout(positions, tablesData, relationships);
            const after = Math.hypot(
                optimized.users.x - optimized.orders.x,
                optimized.users.y - optimized.orders.y
            );

            expect(after).toBeLessThan(before);
        });

        test('delegates to optimizeGroupedLayout when groups are present', () => {
            const tablesData = { a: { columns: [] }, b: { columns: [] } };
            const positions = { a: { x: 0, y: 0 }, b: { x: 500, y: 500 } };
            const groups = { g1: { tables: ['a', 'b'] } };

            expect(() => engine.optimizeLayout(positions, tablesData, [], groups)).not.toThrow();
        });

        test('pushes unrelated nearby tables apart via repulsion', () => {
            const tablesData = { a: { columns: [] }, b: { columns: [] } };
            const positions = { a: { x: 100, y: 100 }, b: { x: 140, y: 100 } };

            const before = Math.abs(positions.b.x - positions.a.x);
            const optimized = engine.optimizeLayout(positions, tablesData, []);
            const after = Math.abs(optimized.b.x - optimized.a.x);

            expect(after).toBeGreaterThan(before);
        });

        test.each(['hierarchical', 'elk'])(
            'never moves tables on the Y axis when the current layout type is %s',
            layoutType => {
                engine.setLayoutType(layoutType);
                const tablesData = {
                    orders: { columns: [{ name: 'user_id', foreign_key: { table: 'users' } }] },
                    users: { columns: [] },
                };
                const positions = {
                    orders: { x: 100, y: 100 },
                    users: { x: 400, y: 300 },
                };
                const relationships = [{ from: 'orders', to: 'users' }];

                const optimized = engine.optimizeLayout(positions, tablesData, relationships);

                expect(optimized.orders.y).toBe(100);
                expect(optimized.users.y).toBe(300);
            }
        );
    });

    describe('isLayeredLayout', () => {
        test.each([
            ['hierarchical', true],
            ['elk', true],
            ['grid', false],
            ['circular', false],
        ])('%s → %s', (layoutType, expected) => {
            engine.setLayoutType(layoutType);
            expect(engine.isLayeredLayout()).toBe(expected);
        });
    });

    describe('optimizeGroupedLayout', () => {
        test('pulls connected groups together and resolves overlap between unconnected groups', () => {
            const tableNames = ['a', 'b', 'c', 'd'];
            const tablesData = Object.fromEntries(tableNames.map(n => [n, { columns: [] }]));
            const groups = {
                g1: { tables: ['a'] },
                g2: { tables: ['b'] },
                g3: { tables: ['c', 'd'] },
            };
            const positions = {
                a: { x: 100, y: 100 },
                b: { x: 3000, y: 3000 },
                c: { x: 100, y: 110 },
                d: { x: 200, y: 110 },
            };
            const relationships = [{ from: 'a', to: 'b' }];

            const optimized = engine.optimizeGroupedLayout(
                positions,
                tablesData,
                relationships,
                groups
            );
            expect(Object.keys(optimized).sort()).toEqual(tableNames);

            const distAB = Math.hypot(optimized.b.x - optimized.a.x, optimized.b.y - optimized.a.y);
            const before = Math.hypot(positions.b.x - positions.a.x, positions.b.y - positions.a.y);
            expect(distAB).toBeLessThan(before);
        });

        test('handles tables with no explicit group as "_ungrouped"', () => {
            const tablesData = { a: { columns: [] }, b: { columns: [] } };
            const positions = { a: { x: 0, y: 0 }, b: { x: 50, y: 50 } };
            const groups = { g1: { tables: ['a'] } };

            expect(() =>
                engine.optimizeGroupedLayout(positions, tablesData, [], groups)
            ).not.toThrow();
        });

        test('scattered ungrouped tables do not form one box that shoves groups away', () => {
            const tableNames = ['a', 'b', 'left', 'right'];
            const tablesData = Object.fromEntries(tableNames.map(n => [n, { columns: [] }]));
            const groups = { g1: { tables: ['a'] }, g2: { tables: ['b'] } };
            // Ungrouped tables either side of both groups: their bounding box covers them
            const positions = {
                a: { x: 1200, y: 1000 },
                b: { x: 2200, y: 1000 },
                left: { x: 100, y: 1000 },
                right: { x: 3400, y: 1000 },
            };

            const optimized = engine.optimizeGroupedLayout(positions, tablesData, [], groups);
            ['a', 'b'].forEach(name => {
                expect(Math.abs(optimized[name].x - positions[name].x)).toBeLessThan(100);
                expect(Math.abs(optimized[name].y - positions[name].y)).toBeLessThan(100);
            });
        });

        test('pushes an ungrouped table out of a group box', () => {
            const tablesData = { a: { columns: [] }, loose: { columns: [] } };
            const groups = { g1: { tables: ['a'] } };
            const positions = { a: { x: 1000, y: 1000 }, loose: { x: 1010, y: 1010 } };

            const optimized = engine.optimizeGroupedLayout(positions, tablesData, [], groups);
            const box = engine._computeGroupBox(['a'], optimized, tablesData);
            const dim = engine.getTableDimensions('loose', tablesData.loose);
            const p = optimized.loose;
            const inside =
                p.x < box.x + box.width &&
                p.x + dim.width > box.x &&
                p.y < box.y + box.height &&
                p.y + dim.height > box.y;
            expect(inside).toBe(false);
        });
    });

    describe('table focus', () => {
        const fk = table => ({ name: `${table}_id`, foreign_key: { table, column: 'id' } });
        const tables = {
            users: { columns: [{ name: 'id' }] },
            orders: { columns: [{ name: 'id' }, fk('users'), fk('orders')] },
            order_items: { columns: [{ name: 'id' }, fk('orders'), fk('products')] },
            products: { columns: [{ name: 'id' }] },
            invoices: { columns: [{ name: 'id' }, fk('orders')] },
            audit: { columns: [{ name: 'id' }] },
        };

        test('collectNeighbours returns FK parents and children only', () => {
            expect(engine.collectNeighbours('orders', tables)).toEqual([
                'users',
                'order_items',
                'invoices',
            ]);
        });

        test('collectNeighbours ignores self-references and unknown targets', () => {
            const data = {
                emp: { columns: [fk('emp'), fk('missing')] },
                dept: { columns: [] },
            };
            expect(engine.collectNeighbours('emp', data)).toEqual([]);
            expect(engine.collectNeighbours('audit', tables)).toEqual([]);
        });

        test('calculateRadialLayout centres the table with neighbours on a ring', () => {
            const neighbours = engine.collectNeighbours('orders', tables);
            const positions = engine.calculateRadialLayout('orders', neighbours, tables);
            const centreOf = name => {
                const dim = engine.getTableDimensions(name, tables[name]);
                return {
                    x: positions[name].x + dim.width / 2,
                    y: positions[name].y + dim.height / 2,
                };
            };

            expect(Object.keys(positions).sort()).toEqual([...neighbours, 'orders'].sort());
            const centre = centreOf('orders');
            const distances = neighbours.map(n => {
                const c = centreOf(n);
                return Math.hypot(c.x - centre.x, c.y - centre.y);
            });
            distances.forEach(d => expect(d).toBeCloseTo(distances[0], 5));

            // No table overlaps any other
            const rects = Object.keys(positions).map(name => ({
                ...positions[name],
                ...engine.getTableDimensions(name, tables[name]),
            }));
            rects.forEach((a, i) =>
                rects.slice(i + 1).forEach(b => {
                    const overlap =
                        a.x < b.x + b.width &&
                        a.x + a.width > b.x &&
                        a.y < b.y + b.height &&
                        a.y + a.height > b.y;
                    expect(overlap).toBe(false);
                })
            );
        });

        test('calculateRadialLayout places a lone table without neighbours', () => {
            const positions = engine.calculateRadialLayout('audit', [], tables);
            expect(Object.keys(positions)).toEqual(['audit']);
            expect(Number.isFinite(positions.audit.x)).toBe(true);
            expect(Number.isFinite(positions.audit.y)).toBe(true);
        });

        test('calculateRadialLayout keeps a single neighbour clear of the centre', () => {
            const positions = engine.calculateRadialLayout('invoices', ['orders'], tables);
            const a = {
                ...positions.invoices,
                ...engine.getTableDimensions('invoices', tables.invoices),
            };
            const b = {
                ...positions.orders,
                ...engine.getTableDimensions('orders', tables.orders),
            };
            const overlap =
                a.x < b.x + b.width &&
                a.x + a.width > b.x &&
                a.y < b.y + b.height &&
                a.y + a.height > b.y;
            expect(overlap).toBe(false);
        });
    });
});

describe('selection geometry', () => {
    const rects = {
        a: { x: 0, y: 0, width: 100, height: 50 },
        b: { x: 150, y: 120, width: 60, height: 30 },
        c: { x: 40, y: 300, width: 200, height: 100 },
    };

    test('alignPositions lines tables up on each edge of their bounding box', () => {
        expect(alignPositions(rects, 'left')).toEqual({
            a: { x: 0, y: 0 },
            b: { x: 0, y: 120 },
            c: { x: 0, y: 300 },
        });
        expect(alignPositions(rects, 'right')).toEqual({
            a: { x: 140, y: 0 },
            b: { x: 180, y: 120 },
            c: { x: 40, y: 300 },
        });
        expect(alignPositions(rects, 'top')).toEqual({
            a: { x: 0, y: 0 },
            b: { x: 150, y: 0 },
            c: { x: 40, y: 0 },
        });
        expect(alignPositions(rects, 'bottom')).toEqual({
            a: { x: 0, y: 350 },
            b: { x: 150, y: 370 },
            c: { x: 40, y: 300 },
        });
    });

    test('alignPositions centres tables on the middle of their bounding box', () => {
        // Bounding box spans x 0..240 and y 0..400
        expect(alignPositions(rects, 'centre')).toEqual({
            a: { x: 70, y: 0 },
            b: { x: 90, y: 120 },
            c: { x: 20, y: 300 },
        });
        expect(alignPositions(rects, 'middle')).toEqual({
            a: { x: 0, y: 175 },
            b: { x: 150, y: 185 },
            c: { x: 40, y: 150 },
        });
    });

    test('distributePositions evens out the vertical gaps, keeping the outer tables', () => {
        // Span 0..400, heights 180, so two gaps of 110
        expect(distributePositions(rects, 'vertical')).toEqual({
            a: { x: 0, y: 0 },
            b: { x: 150, y: 160 },
            c: { x: 40, y: 300 },
        });
    });

    test('distributePositions orders tables by position, not by key', () => {
        const row = {
            far: { x: 500, y: 10, width: 100, height: 40 },
            near: { x: 0, y: 20, width: 100, height: 40 },
            mid: { x: 120, y: 30, width: 100, height: 40 },
        };
        // Span 0..600, widths 300, so two gaps of 150
        expect(distributePositions(row, 'horizontal')).toEqual({
            near: { x: 0, y: 20 },
            mid: { x: 250, y: 30 },
            far: { x: 500, y: 10 },
        });
    });

    test('tablesInBox picks tables inside or crossing the box', () => {
        expect(tablesInBox(rects, { x: -10, y: -10, width: 200, height: 140 })).toEqual(['a', 'b']);
        expect(tablesInBox(rects, { x: 200, y: 200, width: 30, height: 50 })).toEqual([]);
        expect(tablesInBox(rects, { x: 230, y: 390, width: 50, height: 50 })).toEqual(['c']);
    });
});

describe('LayoutEngine position preservation', () => {
    let engine;
    const tables = () => ({
        a: { columns: [{ name: 'id', primary_key: true }] },
        b: { columns: [{ name: 'id', primary_key: true }] },
        c: { columns: [{ name: 'a_id', foreign_key: { table: 'a', column: 'id' } }] },
        d: { columns: [{ name: 'id' }] },
    });
    const rect = (engine, name, pos, data) => ({
        ...pos,
        ...engine.getTableDimensions(name, data[name]),
    });
    const overlaps = (engine, data, pos, x, y) =>
        Object.keys(pos).some(
            n =>
                x !== n &&
                y !== n &&
                engine.checkCollision(
                    pos[n],
                    engine.getTableDimensions(n, data[n]),
                    pos[x],
                    engine.getTableDimensions(x, data[x])
                )
        );

    beforeEach(() => {
        engine = new LayoutEngine();
    });

    describe('placeNewTables', () => {
        test('places only the new table and does not mutate the input', () => {
            const data = tables();
            const existing = { a: { x: 100, y: 100 }, b: { x: 900, y: 100 } };
            const copy = JSON.parse(JSON.stringify(existing));
            const added = engine.placeNewTables(existing, ['d'], data);
            expect(Object.keys(added)).toEqual(['d']);
            expect(existing).toEqual(copy);
        });

        test('puts a table with an FK neighbour next to it without overlap', () => {
            const data = tables();
            const existing = { a: { x: 100, y: 100 }, b: { x: 500, y: 100 } };
            const added = engine.placeNewTables(existing, ['c'], data);
            const all = { ...existing, ...added };
            const ra = rect(engine, 'a', existing.a, data);
            const rc = rect(engine, 'c', added.c, data);
            // Adjacent to a, so within a few table sizes
            expect(Math.abs(rc.x - ra.x)).toBeLessThan(ra.width * 3);
            expect(Math.abs(rc.y - ra.y)).toBeLessThan(ra.height * 3);
            expect(overlaps(engine, data, all, 'c', 'c')).toBe(false);
        });

        test('avoids tables sitting where the first candidate would go', () => {
            const data = tables();
            const dim = engine.getTableDimensions('a', data.a);
            const existing = {
                a: { x: 100, y: 100 },
                b: { x: 100 + dim.width + 60, y: 100 },
            };
            const added = engine.placeNewTables(existing, ['c'], data);
            expect(overlaps(engine, data, { ...existing, ...added }, 'c', 'c')).toBe(false);
        });

        test('uses the group when there is no FK neighbour', () => {
            const data = tables();
            const existing = { a: { x: 100, y: 100 }, b: { x: 5000, y: 5000 } };
            const added = engine.placeNewTables(existing, ['d'], data, {
                g: { tables: ['b', 'd'] },
            });
            expect(added.d.x).toBeGreaterThan(4000);
            expect(added.d.y).toBeGreaterThan(4000);
        });

        test('with no neighbour or group goes into free space below everything', () => {
            const data = tables();
            const existing = { a: { x: 100, y: 100 }, b: { x: 900, y: 300 } };
            const added = engine.placeNewTables(existing, ['d'], data);
            const bottom = Math.max(
                ...Object.keys(existing).map(
                    n => existing[n].y + engine.getTableDimensions(n, data[n]).height
                )
            );
            expect(added.d.y).toBeGreaterThan(bottom);
            expect(overlaps(engine, data, { ...existing, ...added }, 'd', 'd')).toBe(false);
        });

        test('several new tables do not overlap each other', () => {
            const data = tables();
            const existing = { a: { x: 100, y: 100 } };
            const added = engine.placeNewTables(existing, ['b', 'c', 'd'], data);
            const all = { ...existing, ...added };
            Object.keys(added).forEach(n => expect(overlaps(engine, data, all, n, n)).toBe(false));
        });

        test('stays out of the box of a group it is not in', () => {
            const data = tables();
            // Going right of its FK neighbour a would land inside the box around b and d
            const existing = {
                a: { x: 0, y: 1000 },
                b: { x: 300, y: 0 },
                d: { x: 1500, y: 2500 },
            };
            const added = engine.placeNewTables(existing, ['c'], data, {
                g: { tables: ['b', 'd'] },
            });
            const c = rect(engine, 'c', added.c, data);
            const d = rect(engine, 'd', existing.d, data);
            const outside =
                c.x + c.width <= 300 ||
                c.x >= d.x + d.width ||
                c.y + c.height <= 0 ||
                c.y >= d.y + d.height;
            expect(outside).toBe(true);
        });
    });
});
