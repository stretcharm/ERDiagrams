// Tests for the join path finder

import { findJoinPath, buildJoinSQL, quoteIdentifier } from '../js/join-path.js';

const fk = (name, table, column = 'id') => ({ name, foreign_key: { table, column } });
const pk = { name: 'id', primary_key: true };

// customers <- orders <- order_items -> products -> categories; regions isolated
const TABLES = {
    customers: { columns: [pk] },
    orders: { columns: [pk, fk('customer_id', 'customers')] },
    order_items: { columns: [pk, fk('order_id', 'orders'), fk('product_id', 'products')] },
    products: { columns: [pk, fk('category_id', 'categories')] },
    categories: { columns: [pk] },
    regions: { columns: [pk] },
};

describe('findJoinPath', () => {
    test('same table gives a single-table path with no joins', () => {
        expect(findJoinPath(TABLES, 'orders', 'orders')).toEqual({
            tables: ['orders'],
            steps: [],
        });
    });

    test('returns null when the tables are not connected', () => {
        expect(findJoinPath(TABLES, 'customers', 'regions')).toBeNull();
    });

    test('returns null for unknown tables', () => {
        expect(findJoinPath(TABLES, 'customers', 'nope')).toBeNull();
        expect(findJoinPath(TABLES, 'nope', 'customers')).toBeNull();
        expect(findJoinPath(undefined, 'a', 'b')).toBeNull();
    });

    test('finds a multi-hop path across FK directions', () => {
        const path = findJoinPath(TABLES, 'customers', 'categories');
        expect(path.tables).toEqual([
            'customers',
            'orders',
            'order_items',
            'products',
            'categories',
        ]);
        expect(path.steps).toEqual([
            {
                from: 'customers',
                to: 'orders',
                fromColumn: 'id',
                toColumn: 'customer_id',
                fkTable: 'orders',
            },
            {
                from: 'orders',
                to: 'order_items',
                fromColumn: 'id',
                toColumn: 'order_id',
                fkTable: 'order_items',
            },
            {
                from: 'order_items',
                to: 'products',
                fromColumn: 'product_id',
                toColumn: 'id',
                fkTable: 'order_items',
            },
            {
                from: 'products',
                to: 'categories',
                fromColumn: 'category_id',
                toColumn: 'id',
                fkTable: 'products',
            },
        ]);
    });

    test('keeps the ON columns on the right side when walked either way', () => {
        const forward = findJoinPath(TABLES, 'orders', 'customers').steps[0];
        expect(forward).toMatchObject({ fromColumn: 'customer_id', toColumn: 'id' });
        const reverse = findJoinPath(TABLES, 'customers', 'orders').steps[0];
        expect(reverse).toMatchObject({ fromColumn: 'id', toColumn: 'customer_id' });
    });

    test('picks the shortest path', () => {
        const tables = {
            a: { columns: [pk, fk('b_id', 'b')] },
            b: { columns: [pk, fk('c_id', 'c')] },
            c: { columns: [pk, fk('d_id', 'd')] },
            d: { columns: [pk, fk('a_id', 'a')] },
        };
        expect(findJoinPath(tables, 'a', 'd').tables).toEqual(['a', 'd']);
    });

    test('uses the first declared FK between the same pair of tables', () => {
        const tables = {
            users: { columns: [pk] },
            tickets: {
                columns: [pk, fk('opened_by', 'users'), fk('closed_by', 'users')],
            },
        };
        const step = findJoinPath(tables, 'tickets', 'users').steps[0];
        expect(step.fromColumn).toBe('opened_by');
    });

    test('ignores self-references and FKs to missing tables', () => {
        const tables = {
            employees: { columns: [pk, fk('manager_id', 'employees'), fk('x_id', 'missing')] },
            depts: { columns: [pk] },
        };
        expect(findJoinPath(tables, 'employees', 'depts')).toBeNull();
    });
});

describe('quoteIdentifier', () => {
    test('leaves plain identifiers bare', () => {
        expect(quoteIdentifier('order_items')).toBe('order_items');
        expect(quoteIdentifier('_x1')).toBe('_x1');
    });

    test('quotes reserved words, spaces, leading digits and escapes quotes', () => {
        expect(quoteIdentifier('order')).toBe('"order"');
        expect(quoteIdentifier('User')).toBe('"User"');
        expect(quoteIdentifier('Order Details')).toBe('"Order Details"');
        expect(quoteIdentifier('1st')).toBe('"1st"');
        expect(quoteIdentifier('a"b')).toBe('"a""b"');
    });
});

describe('buildJoinSQL', () => {
    test('builds JOIN ... ON from the path steps', () => {
        expect(buildJoinSQL(findJoinPath(TABLES, 'customers', 'products'))).toBe(
            [
                'SELECT *',
                'FROM customers',
                'JOIN orders ON customers.id = orders.customer_id',
                'JOIN order_items ON orders.id = order_items.order_id',
                'JOIN products ON order_items.product_id = products.id;',
            ].join('\n')
        );
    });

    test('quotes identifiers that need it', () => {
        const tables = {
            order: { columns: [pk] },
            'Order Details': { columns: [fk('Order ID', 'order')] },
        };
        expect(buildJoinSQL(findJoinPath(tables, 'Order Details', 'order'))).toBe(
            'SELECT *\nFROM "Order Details"\nJOIN "order" ON "Order Details"."Order ID" = "order".id;'
        );
    });

    test('single table and no path', () => {
        expect(buildJoinSQL(findJoinPath(TABLES, 'orders', 'orders'))).toBe(
            'SELECT *\nFROM orders;'
        );
        expect(buildJoinSQL(null)).toBe('');
    });
});
