// Test Suite for Utility Functions
// Run with a test framework like Jest or Mocha

import {
    validateYAML,
    debounce,
    deepClone,
    rectanglesOverlap,
    distance,
    clamp,
    escapeHtml,
    patchTableViewYaml,
    zoomAnchoredPan,
} from '../js/utils.js';

describe('Utility Functions', () => {
    describe('validateYAML', () => {
        test('should validate correct YAML structure', () => {
            const validData = {
                tables: {
                    users: {
                        columns: [
                            { name: 'id', type: 'INTEGER', primary_key: true },
                            { name: 'email', type: 'VARCHAR(255)' },
                        ],
                    },
                },
            };

            const result = validateYAML(validData);
            expect(result.valid).toBe(true);
            expect(result.errors).toHaveLength(0);
        });

        test('should reject YAML without tables', () => {
            const invalidData = { groups: {} };
            const result = validateYAML(invalidData);

            expect(result.valid).toBe(false);
            expect(result.errors.length).toBeGreaterThan(0);
        });

        test('should reject tables without columns', () => {
            const invalidData = {
                tables: {
                    users: {},
                },
            };

            const result = validateYAML(invalidData);
            expect(result.valid).toBe(false);
        });

        test.each([
            ['null table', { tables: { users: null } }, /Table "users"/],
            ['scalar table', { tables: { users: 'oops' } }, /Table "users"/],
            [
                'null columns',
                { tables: { users: { columns: null } } },
                /Table "users" is missing columns/,
            ],
            ['null column entry', { tables: { users: { columns: [null] } } }, /Column at index 0/],
            [
                'scalar column entry',
                { tables: { users: { columns: ['id'] } } },
                /Column at index 0/,
            ],
            [
                'scalar foreign_key',
                {
                    tables: {
                        users: { columns: [{ name: 'id', type: 'INTEGER', foreign_key: 'x' }] },
                    },
                },
                /Foreign key in column "id"/,
            ],
            [
                'null group',
                {
                    tables: { users: { columns: [{ name: 'id', type: 'INTEGER' }] } },
                    groups: { g: null },
                },
                /Group "g"/,
            ],
            [
                'scalar groups',
                { tables: { users: { columns: [{ name: 'id', type: 'INTEGER' }] } }, groups: 'x' },
                /"groups"/,
            ],
            ['null tables', { tables: null }, /"tables"/],
            [
                'tables as list',
                { tables: [{ columns: [{ name: 'id', type: 'INTEGER' }] }] },
                /"tables"/,
            ],
        ])('should return an error instead of throwing for %s', (_label, data, pattern) => {
            let result;
            expect(() => {
                result = validateYAML(data);
            }).not.toThrow();
            expect(result.valid).toBe(false);
            expect(result.errors.some(e => pattern.test(e))).toBe(true);
        });

        test('should detect invalid foreign key references', () => {
            const invalidData = {
                tables: {
                    posts: {
                        columns: [
                            {
                                name: 'user_id',
                                type: 'INTEGER',
                                foreign_key: {
                                    table: 'nonexistent_table',
                                    column: 'id',
                                },
                            },
                        ],
                    },
                },
            };

            const result = validateYAML(invalidData);
            expect(result.valid).toBe(false);
            expect(result.errors.some(e => e.includes('non-existent'))).toBe(true);
        });

        test('should validate groups correctly', () => {
            const dataWithGroups = {
                tables: {
                    users: {
                        columns: [{ name: 'id', type: 'INTEGER' }],
                    },
                },
                groups: {
                    core: {
                        name: 'Core Tables',
                        tables: ['users'],
                    },
                },
            };

            const result = validateYAML(dataWithGroups);
            expect(result.valid).toBe(true);
        });

        test('should detect invalid group references', () => {
            const invalidData = {
                tables: {
                    users: {
                        columns: [{ name: 'id', type: 'INTEGER' }],
                    },
                },
                groups: {
                    core: {
                        name: 'Core Tables',
                        tables: ['nonexistent'],
                    },
                },
            };

            const result = validateYAML(invalidData);
            expect(result.valid).toBe(false);
        });

        test('always returns a warnings array', () => {
            const data = {
                tables: {
                    users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
                },
            };
            const result = validateYAML(data);
            expect(Array.isArray(result.warnings)).toBe(true);
        });

        test('should error on non-existent FK target column', () => {
            const data = {
                tables: {
                    users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
                    posts: {
                        columns: [
                            {
                                name: 'user_id',
                                type: 'INTEGER',
                                foreign_key: { table: 'users', column: 'nonexistent_col' },
                            },
                        ],
                    },
                },
            };
            const result = validateYAML(data);
            expect(result.valid).toBe(false);
            expect(result.errors.some(e => e.includes('non-existent column'))).toBe(true);
        });

        test('should not error when FK target column exists', () => {
            const data = {
                tables: {
                    users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
                    posts: {
                        columns: [
                            { name: 'id', type: 'INTEGER', primary_key: true },
                            {
                                name: 'user_id',
                                type: 'INTEGER',
                                foreign_key: { table: 'users', column: 'id' },
                            },
                        ],
                    },
                },
            };
            const result = validateYAML(data);
            expect(result.errors.filter(e => e.includes('column'))).toHaveLength(0);
        });

        test('should warn on invalid cardinality value', () => {
            const data = {
                tables: {
                    users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
                    posts: {
                        columns: [
                            { name: 'id', type: 'INTEGER', primary_key: true },
                            {
                                name: 'user_id',
                                type: 'INTEGER',
                                foreign_key: {
                                    table: 'users',
                                    column: 'id',
                                    cardinality: 'bad-value',
                                },
                            },
                        ],
                    },
                },
            };
            const result = validateYAML(data);
            expect(result.valid).toBe(true);
            expect(result.warnings.some(w => w.includes('cardinality'))).toBe(true);
        });

        test('should not warn on valid cardinality values', () => {
            for (const card of ['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many']) {
                const data = {
                    tables: {
                        a: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
                        b: {
                            columns: [
                                { name: 'id', type: 'INTEGER', primary_key: true },
                                {
                                    name: 'a_id',
                                    type: 'INTEGER',
                                    foreign_key: { table: 'a', column: 'id', cardinality: card },
                                },
                            ],
                        },
                    },
                };
                const result = validateYAML(data);
                expect(result.warnings.some(w => w.includes('cardinality'))).toBe(false);
            }
        });

        test('should error on duplicate column names', () => {
            const data = {
                tables: {
                    users: {
                        columns: [
                            { name: 'id', type: 'INTEGER', primary_key: true },
                            { name: 'id', type: 'VARCHAR(255)' },
                        ],
                    },
                },
            };
            const result = validateYAML(data);
            expect(result.valid).toBe(false);
            expect(result.errors.some(e => e.includes('Duplicate column'))).toBe(true);
        });

        test('should warn when table has no primary key', () => {
            const data = {
                tables: {
                    users: { columns: [{ name: 'email', type: 'VARCHAR(255)' }] },
                },
            };
            const result = validateYAML(data);
            expect(result.valid).toBe(true);
            expect(result.warnings.some(w => w.includes('no primary key'))).toBe(true);
        });

        test('should warn when table has multiple primary keys', () => {
            const data = {
                tables: {
                    users: {
                        columns: [
                            { name: 'id', type: 'INTEGER', primary_key: true },
                            { name: 'alt_id', type: 'INTEGER', primary_key: true },
                        ],
                    },
                },
            };
            const result = validateYAML(data);
            expect(result.valid).toBe(true);
            expect(result.warnings.some(w => w.includes('primary key columns'))).toBe(true);
        });

        test('should warn when a table belongs to multiple groups', () => {
            const data = {
                tables: {
                    users: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
                },
                groups: {
                    groupA: { name: 'Group A', tables: ['users'] },
                    groupB: { name: 'Group B', tables: ['users'] },
                },
            };
            const result = validateYAML(data);
            expect(result.valid).toBe(true);
            expect(result.warnings.some(w => w.includes('multiple groups'))).toBe(true);
        });
    });

    describe('debounce', () => {
        jest.useFakeTimers();

        test('should delay function execution', () => {
            const mockFn = jest.fn();
            const debouncedFn = debounce(mockFn, 100);

            debouncedFn();
            expect(mockFn).not.toHaveBeenCalled();

            jest.advanceTimersByTime(100);
            expect(mockFn).toHaveBeenCalledTimes(1);
        });

        test('should cancel previous calls', () => {
            const mockFn = jest.fn();
            const debouncedFn = debounce(mockFn, 100);

            debouncedFn();
            debouncedFn();
            debouncedFn();

            jest.advanceTimersByTime(100);
            expect(mockFn).toHaveBeenCalledTimes(1);
        });
    });

    describe('deepClone', () => {
        test('should clone simple objects', () => {
            const obj = { a: 1, b: 'test' };
            const cloned = deepClone(obj);

            expect(cloned).toEqual(obj);
            expect(cloned).not.toBe(obj);
        });

        test('should clone nested objects', () => {
            const obj = {
                a: 1,
                b: { c: 2, d: { e: 3 } },
            };
            const cloned = deepClone(obj);

            expect(cloned).toEqual(obj);
            expect(cloned.b).not.toBe(obj.b);
            expect(cloned.b.d).not.toBe(obj.b.d);
        });

        test('should clone arrays', () => {
            const arr = [1, 2, { a: 3 }];
            const cloned = deepClone(arr);

            expect(cloned).toEqual(arr);
            expect(cloned).not.toBe(arr);
            expect(cloned[2]).not.toBe(arr[2]);
        });

        test('should clone keys that shadow Object.prototype members', () => {
            const obj = JSON.parse(
                '{"hasOwnProperty":{"x":1},"constructor":2,"__proto__":{"polluted":true}}'
            );
            const cloned = deepClone(obj);

            expect(cloned.hasOwnProperty).toEqual({ x: 1 });
            expect(cloned.constructor).toBe(2);
            expect(Object.keys(cloned)).toEqual(['hasOwnProperty', 'constructor', '__proto__']);
            expect(Object.getPrototypeOf(cloned)).toBe(Object.prototype);
            expect({}.polluted).toBeUndefined();
        });

        test('should handle null and undefined', () => {
            expect(deepClone(null)).toBe(null);
            expect(deepClone(undefined)).toBe(undefined);
        });

        test('should clone dates', () => {
            const date = new Date('2024-01-01');
            const cloned = deepClone(date);

            expect(cloned).toEqual(date);
            expect(cloned).not.toBe(date);
        });
    });

    describe('rectanglesOverlap', () => {
        test('should detect overlapping rectangles', () => {
            const rect1 = { x: 0, y: 0, width: 100, height: 100 };
            const rect2 = { x: 50, y: 50, width: 100, height: 100 };

            expect(rectanglesOverlap(rect1, rect2)).toBe(true);
        });

        test('should detect non-overlapping rectangles', () => {
            const rect1 = { x: 0, y: 0, width: 100, height: 100 };
            const rect2 = { x: 200, y: 200, width: 100, height: 100 };

            expect(rectanglesOverlap(rect1, rect2)).toBe(false);
        });

        test('should handle touching rectangles', () => {
            const rect1 = { x: 0, y: 0, width: 100, height: 100 };
            const rect2 = { x: 100, y: 0, width: 100, height: 100 };

            expect(rectanglesOverlap(rect1, rect2)).toBe(false);
        });
    });

    describe('distance', () => {
        test('should calculate distance between points', () => {
            const p1 = { x: 0, y: 0 };
            const p2 = { x: 3, y: 4 };

            expect(distance(p1, p2)).toBe(5);
        });

        test('should handle same point', () => {
            const p = { x: 5, y: 5 };

            expect(distance(p, p)).toBe(0);
        });

        test('should handle negative coordinates', () => {
            const p1 = { x: -3, y: -4 };
            const p2 = { x: 0, y: 0 };

            expect(distance(p1, p2)).toBe(5);
        });
    });

    describe('clamp', () => {
        test('should clamp value to range', () => {
            expect(clamp(5, 0, 10)).toBe(5);
            expect(clamp(-5, 0, 10)).toBe(0);
            expect(clamp(15, 0, 10)).toBe(10);
        });

        test('should handle edge cases', () => {
            expect(clamp(0, 0, 10)).toBe(0);
            expect(clamp(10, 0, 10)).toBe(10);
        });
    });

    describe('escapeHtml', () => {
        test('should escape HTML special characters', () => {
            const input = '<script>alert("XSS")</script>';
            const output = escapeHtml(input);

            expect(output).not.toContain('<script>');
            expect(output).toContain('&lt;');
            expect(output).toContain('&gt;');
        });

        test('should handle quotes', () => {
            const input = '"quoted" & \'single\'';
            const output = escapeHtml(input);

            expect(output).toContain('&quot;');
            expect(output).toContain('&#x27;');
        });

        test('should handle plain text', () => {
            const input = 'Plain text';
            const output = escapeHtml(input);

            expect(output).toBe(input);
        });
    });
});

describe('Integration Tests', () => {
    test('should validate and process complete YAML', () => {
        const yamlData = {
            groups: {
                core: {
                    name: 'Core Tables',
                    tables: ['users', 'posts'],
                },
            },
            tables: {
                users: {
                    description: 'User accounts',
                    columns: [
                        { name: 'id', type: 'INTEGER', primary_key: true },
                        { name: 'email', type: 'VARCHAR(255)', unique: true },
                    ],
                },
                posts: {
                    description: 'Blog posts',
                    columns: [
                        { name: 'id', type: 'INTEGER', primary_key: true },
                        {
                            name: 'user_id',
                            type: 'INTEGER',
                            foreign_key: {
                                table: 'users',
                                column: 'id',
                                cardinality: 'many-to-one',
                            },
                        },
                        { name: 'title', type: 'VARCHAR(255)' },
                    ],
                },
            },
        };

        const result = validateYAML(yamlData);
        expect(result.valid).toBe(true);
        expect(result.errors).toHaveLength(0);
    });
});

describe('patchTableViewYaml', () => {
    const src = [
        '# header comment',
        'tables:',
        '  users:   # the users',
        '    columns: [a, b]',
        '    view:',
        '      column_mode: all   # keep',
        '  # between',
        '  orders:',
        '    columns:',
        '      - name: id',
        '',
    ].join('\n');

    test('adds a view block, keeping comments', () => {
        const out = patchTableViewYaml(src, 'orders', 'detail_mode', 'simple');
        expect(out).toContain('# header comment');
        expect(out).toContain(
            '  orders:\n    columns:\n      - name: id\n    view:\n      detail_mode: simple'
        );
    });

    test('adds, replaces and removes keys in an existing view', () => {
        let out = patchTableViewYaml(src, 'users', 'max_visible_columns', 5);
        expect(out).toContain(
            '      column_mode: all   # keep\n      max_visible_columns: 5\n  # between'
        );
        out = patchTableViewYaml(out, 'users', 'column_mode', 'key-ref-only');
        expect(out).toContain('      column_mode: key-ref-only   # keep');
        out = patchTableViewYaml(out, 'users', 'column_mode', null);
        out = patchTableViewYaml(out, 'users', 'max_visible_columns', null);
        expect(out).not.toContain('view:');
        expect(out).toContain('columns: [a, b]');
    });

    test('preserves CRLF line endings', () => {
        const out = patchTableViewYaml(
            src.replace(/\n/g, '\r\n'),
            'orders',
            'detail_mode',
            'simple'
        );
        expect(out).toContain('\r\n      detail_mode: simple');
        expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    });

    test('returns null for unpatchable input', () => {
        expect(patchTableViewYaml(src, 'missing', 'detail_mode', 'simple')).toBeNull();
        expect(
            patchTableViewYaml('tables:\n  t: {columns: []}\n', 't', 'detail_mode', 'simple')
        ).toBeNull();
        expect(
            patchTableViewYaml('tables:\n  t:\n    view: {a: 1}\n', 't', 'detail_mode', 'simple')
        ).toBeNull();
    });
});

describe('zoomAnchoredPan', () => {
    test('keeps the anchor point fixed in world space', () => {
        const pan = { x: 40, y: -20 };
        const anchor = { x: 300, y: 200 };
        const world = { x: (anchor.x - pan.x) / 1, y: (anchor.y - pan.y) / 1 };
        const next = zoomAnchoredPan(1, pan, 2, anchor);
        expect(next.x + world.x * 2).toBeCloseTo(anchor.x);
        expect(next.y + world.y * 2).toBeCloseTo(anchor.y);
    });

    test('is a no-op when zoom is unchanged', () => {
        expect(zoomAnchoredPan(1.5, { x: 10, y: 20 }, 1.5, { x: 99, y: 7 })).toEqual({
            x: 10,
            y: 20,
        });
    });
});
