// Test Suite for the ELK layout mapping (#37)

import fs from 'fs';
import path from 'path';
import { buildElkGraph, elkGraphToPositions, loadElkFromSource } from '../js/elk-layout.js';
import { LayoutEngine } from '../js/layout-engine.js';

const fixedEngine = {
    spacing: 'normal',
    getTableDimensions: name => ({ width: 200, height: name === 'big' ? 300 : 100 }),
};

const tables = {
    users: { columns: [{ name: 'id', primary_key: true }] },
    orders: {
        columns: [
            { name: 'id', primary_key: true },
            { name: 'user_id', foreign_key: { table: 'users', column: 'id' } },
            { name: 'parent_id', foreign_key: { table: 'orders', column: 'id' } },
            { name: 'ghost_id', foreign_key: { table: 'missing', column: 'id' } },
        ],
    },
    big: {
        columns: [{ name: 'order_id' }, { name: 'line_no' }],
        foreign_keys: [
            {
                columns: ['order_id', 'line_no'],
                references: { table: 'orders', columns: ['id', 'line_no'] },
            },
        ],
    },
};

describe('buildElkGraph', () => {
    test('maps tables to sized nodes and each FK to one owner → referenced edge', () => {
        const graph = buildElkGraph(['users', 'orders', 'big'], tables, null, fixedEngine);

        expect(graph.layoutOptions['elk.algorithm']).toBe('org.eclipse.elk.layered');
        expect(graph.children).toEqual([
            { id: 't:users', width: 200, height: 100 },
            { id: 't:orders', width: 200, height: 100 },
            { id: 't:big', width: 200, height: 300 },
        ]);
        // Self-reference and missing target are skipped; the composite FK counts once
        expect(graph.edges.map(e => [e.sources[0], e.targets[0]])).toEqual([
            ['t:orders', 't:users'],
            ['t:big', 't:orders'],
        ]);
    });

    test('maps groups to compound nodes; a table in two groups joins the first', () => {
        const groups = {
            sales: { tables: ['orders', 'big'] },
            other: { tables: ['big'] },
        };
        const graph = buildElkGraph(['users', 'orders', 'big'], tables, groups, fixedEngine);

        expect(graph.children.map(c => c.id)).toEqual(['t:users', 'g:sales']);
        const sales = graph.children[1];
        expect(sales.children.map(c => c.id)).toEqual(['t:orders', 't:big']);
        expect(sales.layoutOptions['elk.padding']).toBeDefined();
        // Edges stay on the root so ELK can route across group boundaries
        expect(graph.edges).toHaveLength(2);
    });

    test('scales spacing with the engine spacing setting', () => {
        const normal = buildElkGraph(['users'], tables, null, fixedEngine);
        const wide = buildElkGraph(['users'], tables, null, { ...fixedEngine, spacing: 'wide' });
        expect(Number(wide.layoutOptions['elk.spacing.nodeNode'])).toBeGreaterThan(
            Number(normal.layoutOptions['elk.spacing.nodeNode'])
        );
    });
});

describe('elkGraphToPositions', () => {
    test('converts parent-relative coordinates to absolute table positions', () => {
        const positions = elkGraphToPositions({
            id: 'root',
            children: [
                { id: 't:users', x: 80, y: 80 },
                {
                    id: 'g:sales',
                    x: 400,
                    y: 100,
                    children: [
                        { id: 't:orders', x: 60, y: 100 },
                        { id: 't:big', x: 320, y: 100 },
                    ],
                },
            ],
        });

        expect(positions).toEqual({
            users: { x: 80, y: 80 },
            orders: { x: 460, y: 200 },
            big: { x: 720, y: 200 },
        });
    });
});

describe('vendored ELK', () => {
    test('lays out a small grouped graph without overlaps', async () => {
        const source = fs.readFileSync(
            path.join(process.cwd(), 'vendor/elkjs/elk.bundled.js'),
            'utf8'
        );
        const ELK = loadElkFromSource(source);
        const engine = new LayoutEngine();
        const names = ['users', 'orders', 'big'];
        const groups = { sales: { tables: ['orders', 'big'] } };

        const graph = await new ELK().layout(buildElkGraph(names, tables, groups, engine));
        const positions = elkGraphToPositions(graph);

        expect(Object.keys(positions).sort()).toEqual(['big', 'orders', 'users']);
        const rects = names.map(n => ({
            ...positions[n],
            ...engine.getTableDimensions(n, tables[n]),
        }));
        rects.forEach((a, i) =>
            rects.slice(i + 1).forEach(b => {
                const overlap =
                    a.x < b.x + b.width &&
                    b.x < a.x + a.width &&
                    a.y < b.y + b.height &&
                    b.y < a.y + a.height;
                expect(overlap).toBe(false);
            })
        );
        // FK owners sit above the tables they reference, as in Hierarchical
        expect(positions.big.y).toBeLessThan(positions.orders.y);
    });
});
