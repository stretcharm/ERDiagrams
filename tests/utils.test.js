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
    panToRevealRect,
    displaySettingsFor,
    setLayoutBlock,
    exportBaseName,
    matchLineEndings,
    sameData,
    pinchTransform,
    lintSchema,
    upsertView,
    replaceTopLevelYamlBlock,
    searchTables,
    parseSourceUrl,
    fileNameFromUrl,
    tableForeignKeys,
    tableIndexes,
    enumValues,
    showToast,
    MAX_ERROR_TOASTS,
} from '../js/utils.js';
import jsyaml from 'js-yaml';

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

        test('treats several primary_key columns as one composite key, without a warning', () => {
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
            expect(result.warnings).toEqual([]);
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

describe('views validation', () => {
    const base = () => ({
        tables: {
            a: { columns: [{ name: 'id', type: 'int', primary_key: true }] },
            b: { columns: [{ name: 'id', type: 'int', primary_key: true }] },
        },
    });
    const check = views => validateYAML({ ...base(), views });

    test('accepts a well-formed view, with or without name and positions', () => {
        const result = check({
            v1: { name: 'One', tables: ['a', 'b'], positions: { a: { x: 0, y: 10.5 } } },
            v2: { tables: ['b'] },
        });
        expect(result.valid).toBe(true);
        expect(result.warnings).toEqual([]);
        expect(check(null).valid).toBe(true);
    });

    test('warns, but still loads, when a view lists an unknown table', () => {
        const result = check({ v: { tables: ['a', 'ghost'] } });
        expect(result.valid).toBe(true);
        expect(result.warnings).toContain('View "v" references non-existent table "ghost"');
    });

    test.each([
        ['views is a list', ['a'], '"views" must be an object'],
        ['a view is not a mapping', { v: ['a'] }, 'View "v" must be an object'],
        ['tables is missing', { v: { name: 'V' } }, 'non-empty list of table names'],
        ['tables is empty', { v: { tables: [] } }, 'non-empty list of table names'],
        ['tables has a non-string', { v: { tables: [1] } }, 'non-empty list of table names'],
        ['name is not a string', { v: { name: 3, tables: ['a'] } }, 'name that is not a string'],
        ['positions is a list', { v: { tables: ['a'], positions: [] } }, 'positions must map'],
        [
            'a position lacks y',
            { v: { tables: ['a'], positions: { a: { x: 1 } } } },
            'positions must map',
        ],
        [
            'a position is not numeric',
            { v: { tables: ['a'], positions: { a: { x: '1', y: 2 } } } },
            'positions must map',
        ],
    ])('rejects views when %s', (_label, views, message) => {
        const result = check(views);
        expect(result.valid).toBe(false);
        expect(result.errors.join('\n')).toContain(message);
    });
});

describe('upsertView', () => {
    test('adds a view keyed by a slug of the name, rounding positions', () => {
        const existing = { other: { tables: ['b'] } };
        const { views, key } = upsertView(existing, '  Billing & Orders ', ['a', 'b'], {
            a: { x: 1.4, y: 2.6 },
            b: { x: 10, y: 20 },
            c: { x: 0, y: 0 },
        });
        expect(key).toBe('billing_orders');
        expect(views.billing_orders).toEqual({
            name: 'Billing & Orders',
            tables: ['a', 'b'],
            positions: { a: { x: 1, y: 3 }, b: { x: 10, y: 20 } },
        });
        expect(views.other).toBe(existing.other);
        expect(existing.billing_orders).toBeUndefined();
    });

    test('replaces a view with the same key and omits positions when none are known', () => {
        const { views, key } = upsertView({ v: { tables: ['b'] } }, 'V', ['a'], {});
        expect(key).toBe('v');
        expect(views).toEqual({ v: { name: 'V', tables: ['a'] } });
        expect(upsertView(null, '!!!', ['a'], {}).key).toBe('view');
    });
});

describe('replaceTopLevelYamlBlock', () => {
    const src = [
        '# header',
        'tables:',
        '  a:',
        '    columns: [{name: id, type: int}]  # keep me',
        'views:',
        '  old:',
        '    tables: [a]',
        '# trailing comment',
        'settings:',
        '  detail_mode: simple',
        '',
    ].join('\n');
    const block = jsyaml.dump({ views: { v: { name: 'V', tables: ['a'] } } });

    test('replaces an existing block, keeping comments elsewhere', () => {
        const out = replaceTopLevelYamlBlock(src, 'views', block);
        expect(out).toContain('# header');
        expect(out).toContain('# keep me');
        expect(out).toContain('# trailing comment\nsettings:');
        expect(out).not.toContain('old:');
        expect(jsyaml.load(out).views).toEqual({ v: { name: 'V', tables: ['a'] } });
        expect(jsyaml.load(out).settings).toEqual({ detail_mode: 'simple' });
    });

    test('appends a missing block and removes one', () => {
        const without = replaceTopLevelYamlBlock(src, 'views', null);
        expect(jsyaml.load(without).views).toBeUndefined();
        expect(without).toContain('# keep me');
        const added = replaceTopLevelYamlBlock(without, 'views', block);
        expect(jsyaml.load(added).views).toEqual({ v: { name: 'V', tables: ['a'] } });
        expect(replaceTopLevelYamlBlock(without, 'views', null)).toBe(without);
    });

    test('round-trips: saved views load back and validate', () => {
        const { views } = upsertView(null, 'Core', ['a'], { a: { x: 5, y: 6 } });
        const out = replaceTopLevelYamlBlock(src, 'views', jsyaml.dump({ views }));
        const data = jsyaml.load(out);
        expect(data.views).toEqual(views);
        expect(validateYAML(data).valid).toBe(true);
    });

    test('preserves CRLF line endings', () => {
        const out = replaceTopLevelYamlBlock(src.replace(/\n/g, '\r\n'), 'views', block);
        expect(out.replace(/\r\n/g, '')).not.toContain('\n');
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

describe('pinchTransform', () => {
    const pan = { x: 40, y: -20 };
    const mid = { x: 300, y: 200 };

    test('keeps the gesture midpoint fixed in world space when fingers spread', () => {
        const world = { x: (mid.x - pan.x) / 1, y: (mid.y - pan.y) / 1 };
        const next = pinchTransform(1, pan, mid, mid, 100, 200, 0.1, 3);
        expect(next.zoom).toBeCloseTo(2);
        expect(next.pan.x + world.x * next.zoom).toBeCloseTo(mid.x);
        expect(next.pan.y + world.y * next.zoom).toBeCloseTo(mid.y);
    });

    test('zooms out when fingers move together', () => {
        expect(pinchTransform(1, pan, mid, mid, 200, 100, 0.1, 3).zoom).toBeCloseTo(0.5);
    });

    test('clamps to the zoom limits', () => {
        expect(pinchTransform(1, pan, mid, mid, 10, 1000, 0.1, 3).zoom).toBe(3);
        expect(pinchTransform(1, pan, mid, mid, 1000, 10, 0.1, 3).zoom).toBe(0.1);
    });

    test('is a no-op when nothing moves', () => {
        expect(pinchTransform(1.5, pan, mid, mid, 120, 120, 0.1, 3)).toEqual({
            zoom: 1.5,
            pan,
        });
    });

    test('follows the midpoint when the fingers drag without spreading', () => {
        const moved = { x: mid.x + 30, y: mid.y - 10 };
        const next = pinchTransform(1, pan, mid, moved, 100, 100, 0.1, 3);
        expect(next.zoom).toBe(1);
        expect(next.pan).toEqual({ x: pan.x + 30, y: pan.y - 10 });
    });
});

describe('lintSchema', () => {
    const pk = (name = 'id', type = 'INTEGER') => ({ name, type, primary_key: true });
    const fk = (name, type, table, column = 'id') => ({
        name,
        type,
        foreign_key: { table, column },
    });
    const codes = (findings, code) => findings.filter(f => f.code === code);

    test('returns no findings for a clean, connected schema', () => {
        const data = {
            tables: {
                users: { columns: [pk()] },
                orders: { columns: [pk(), fk('user_id', 'INT', 'users')] },
            },
        };
        expect(lintSchema(data)).toEqual([]);
    });

    test('tolerates missing or malformed input', () => {
        expect(lintSchema(null)).toEqual([]);
        expect(lintSchema({})).toEqual([]);
        expect(lintSchema({ tables: [] })).toEqual([]);
    });

    describe('missing FK targets', () => {
        test('reports an FK to a missing table as an error', () => {
            const data = {
                tables: { orders: { columns: [pk(), fk('user_id', 'INTEGER', 'users')] } },
            };
            expect(codes(lintSchema(data), 'fk-missing-table')).toEqual([
                {
                    severity: 'error',
                    code: 'fk-missing-table',
                    table: 'orders',
                    column: 'user_id',
                    message: 'orders.user_id references missing table "users"',
                },
            ]);
        });

        test('reports an FK to a missing column as an error', () => {
            const data = {
                tables: {
                    users: { columns: [pk()] },
                    orders: { columns: [pk(), fk('user_id', 'INTEGER', 'users', 'uid')] },
                },
            };
            const [finding] = codes(lintSchema(data), 'fk-missing-column');
            expect(finding).toMatchObject({
                severity: 'error',
                table: 'orders',
                column: 'user_id',
            });
            expect(finding.message).toContain('"uid"');
        });

        test('does not treat inherited object keys as tables', () => {
            const data = {
                tables: { t: { columns: [pk(), fk('x', 'INTEGER', 'toString', 'id')] } },
            };
            expect(codes(lintSchema(data), 'fk-missing-table')).toHaveLength(1);
        });
    });

    describe('no primary key', () => {
        test('reports a table without a primary key column', () => {
            const data = {
                tables: {
                    logs: { columns: [{ name: 'msg', type: 'TEXT' }] },
                    users: { columns: [pk()] },
                },
            };
            expect(codes(lintSchema(data), 'no-primary-key')).toEqual([
                {
                    severity: 'warning',
                    code: 'no-primary-key',
                    table: 'logs',
                    message: 'Table "logs" has no primary key',
                },
            ]);
        });
    });

    describe('orphan tables', () => {
        test('reports tables with no FKs in or out', () => {
            const data = {
                tables: {
                    users: { columns: [pk()] },
                    orders: { columns: [pk(), fk('user_id', 'INTEGER', 'users')] },
                    settings: { columns: [pk()] },
                },
            };
            const orphans = codes(lintSchema(data), 'orphan-table');
            expect(orphans.map(f => f.table)).toEqual(['settings']);
            expect(orphans[0].severity).toBe('info');
        });

        test('a self-reference alone still counts as orphan', () => {
            const data = {
                tables: {
                    employees: { columns: [pk(), fk('manager_id', 'INTEGER', 'employees')] },
                },
            };
            expect(codes(lintSchema(data), 'orphan-table').map(f => f.table)).toEqual([
                'employees',
            ]);
        });

        test('an FK to a missing table does not link the table', () => {
            const data = {
                tables: { orders: { columns: [pk(), fk('user_id', 'INTEGER', 'users')] } },
            };
            expect(codes(lintSchema(data), 'orphan-table').map(f => f.table)).toEqual(['orders']);
        });
    });

    describe('FK type mismatches', () => {
        const pair = (fkType, refType) => ({
            tables: {
                parent: { columns: [pk('id', refType)] },
                child: { columns: [pk(), fk('parent_id', fkType, 'parent')] },
            },
        });
        const mismatches = (fkType, refType) =>
            codes(lintSchema(pair(fkType, refType)), 'fk-type-mismatch');

        test.each([
            ['INT', 'INTEGER'],
            ['int4', 'Integer'],
            ['INTEGER', 'SERIAL'],
            ['BIGINT', 'BIGSERIAL'],
            ['int8', 'BIGINT'],
            ['VARCHAR(50)', 'VARCHAR(100)'],
            ['varchar(36)', 'CHARACTER VARYING(36)'],
            ['DECIMAL(10,2)', 'NUMERIC(12, 2)'],
            ['uuid', 'UUID'],
        ])('treats %s and %s as the same type', (a, b) => {
            expect(mismatches(a, b)).toEqual([]);
        });

        test.each([
            ['INTEGER', 'VARCHAR(20)'],
            ['INT', 'BIGINT'],
            ['SMALLINT', 'INTEGER'],
            ['UUID', 'VARCHAR(36)'],
        ])('reports %s vs %s', (a, b) => {
            expect(mismatches(a, b)).toEqual([
                {
                    severity: 'warning',
                    code: 'fk-type-mismatch',
                    table: 'child',
                    column: 'parent_id',
                    message: `child.parent_id (${a}) doesn't match parent.id (${b})`,
                },
            ]);
        });

        test('skips the comparison when either type is missing', () => {
            expect(mismatches(undefined, 'INTEGER')).toEqual([]);
        });
    });
});

describe('searchTables', () => {
    const tables = {
        users: {
            description: 'Registered accounts',
            columns: [
                { name: 'id', type: 'INTEGER' },
                { name: 'email', type: 'VARCHAR(255)', description: 'Login address' },
            ],
        },
        orders: {
            columns: [
                { name: 'id', type: 'INTEGER' },
                { name: 'user_id', type: 'INTEGER' },
                { name: 'placed_at', type: 'TIMESTAMP' },
            ],
        },
        customers: { columns: [{ name: 'EMAIL_ADDRESS', type: 'TEXT' }] },
    };

    it('matches table names, with no column matches', () => {
        expect(searchTables(tables, 'ORDER')).toEqual({ tables: ['orders'], columns: {} });
    });

    it('matches column names case-insensitively and reports the columns', () => {
        expect(searchTables(tables, 'email')).toEqual({
            tables: ['users', 'customers'],
            columns: { users: ['email'], customers: ['EMAIL_ADDRESS'] },
        });
    });

    it('matches table and column descriptions', () => {
        expect(searchTables(tables, 'accounts').tables).toEqual(['users']);
        expect(searchTables(tables, 'login').columns).toEqual({ users: ['email'] });
    });

    it('reports both a table-name hit and its matching columns', () => {
        expect(searchTables(tables, 'user')).toEqual({
            tables: ['users', 'orders'],
            columns: { orders: ['user_id'] },
        });
    });

    it('narrows to table names with table:', () => {
        expect(searchTables(tables, 'table:user')).toEqual({ tables: ['users'], columns: {} });
        expect(searchTables(tables, 'table:accounts').tables).toEqual([]);
    });

    it('narrows to column names with col:', () => {
        expect(searchTables(tables, 'col:user')).toEqual({
            tables: ['orders'],
            columns: { orders: ['user_id'] },
        });
        expect(searchTables(tables, 'col:login').tables).toEqual([]);
    });

    it('narrows to column types with type:', () => {
        expect(searchTables(tables, 'TYPE:varchar')).toEqual({
            tables: ['users'],
            columns: { users: ['email'] },
        });
    });

    it('returns nothing for an empty term or missing tables', () => {
        expect(searchTables(tables, 'col:')).toEqual({ tables: [], columns: {} });
        expect(searchTables(undefined, 'id')).toEqual({ tables: [], columns: {} });
        expect(searchTables({ t: {} }, 'x').tables).toEqual([]);
    });
});

describe('parseSourceUrl', () => {
    test('accepts an https URL and returns it normalised', () => {
        expect(parseSourceUrl('  https://raw.githubusercontent.com/o/r/main/er.yml ')).toEqual({
            url: 'https://raw.githubusercontent.com/o/r/main/er.yml',
            error: null,
        });
    });

    test('keeps the query string', () => {
        expect(parseSourceUrl('https://example.com/schema?token=abc&v=1').url).toBe(
            'https://example.com/schema?token=abc&v=1'
        );
    });

    test.each([
        ['http://example.com/er.yml', 'https'],
        ['ftp://example.com/er.yml', 'https'],
        ['file:///etc/passwd', 'https'],
        ['javascript:alert(1)', 'https'],
        ['data:text/plain,tables:', 'https'],
    ])('rejects a non-https URL: %s', (raw, expected) => {
        const result = parseSourceUrl(raw);
        expect(result.url).toBeNull();
        expect(result.error).toContain(expected);
    });

    test('rejects URLs that do not parse', () => {
        expect(parseSourceUrl('not a url').url).toBeNull();
        expect(parseSourceUrl('/relative/er.yml').url).toBeNull();
    });

    test('rejects empty and missing values', () => {
        expect(parseSourceUrl('').url).toBeNull();
        expect(parseSourceUrl('   ').url).toBeNull();
        expect(parseSourceUrl(null).url).toBeNull();
        expect(parseSourceUrl(undefined).url).toBeNull();
    });

    test('rejects credentials in the URL', () => {
        const result = parseSourceUrl('https://user:pass@example.com/er.yml');
        expect(result.url).toBeNull();
        expect(result.error).toContain('credentials');
    });
});

describe('fileNameFromUrl', () => {
    test('returns the last path segment', () => {
        expect(fileNameFromUrl('https://example.com/a/b/schema.sql')).toBe('schema.sql');
    });

    test('ignores the query string and fragment', () => {
        expect(fileNameFromUrl('https://example.com/er.dbml?raw=1#top')).toBe('er.dbml');
    });

    test('decodes percent-encoded names', () => {
        expect(fileNameFromUrl('https://example.com/my%20schema.mmd')).toBe('my schema.mmd');
    });

    test('returns an empty string when the path has no file name', () => {
        expect(fileNameFromUrl('https://example.com/')).toBe('');
        expect(fileNameFromUrl('https://example.com/dir/')).toBe('');
    });

    test('returns an empty string for an invalid URL', () => {
        expect(fileNameFromUrl('nope')).toBe('');
    });
});

describe('composite foreign keys (#173)', () => {
    const schema = () => ({
        tables: {
            order_lines: {
                columns: [
                    { name: 'order_id', type: 'INT', primary_key: true },
                    { name: 'line_no', type: 'INT', primary_key: true },
                ],
            },
            shipments: {
                columns: [
                    { name: 'id', type: 'INT', primary_key: true },
                    { name: 'order_id', type: 'INT' },
                    { name: 'line_no', type: 'INT' },
                ],
                foreign_keys: [
                    {
                        columns: ['order_id', 'line_no'],
                        references: { table: 'order_lines', columns: ['order_id', 'line_no'] },
                        cardinality: 'many-to-one',
                        on_delete: 'CASCADE',
                    },
                ],
            },
        },
    });

    describe('tableForeignKeys', () => {
        test('lists column-level and table-level FKs in one shape', () => {
            const table = schema().tables.shipments;
            table.columns.push({
                name: 'carrier_id',
                type: 'INT',
                foreign_key: { table: 'carriers', column: 'id', cardinality: 'one-to-one' },
            });
            expect(tableForeignKeys(table)).toEqual([
                {
                    columns: ['carrier_id'],
                    refTable: 'carriers',
                    refColumns: ['id'],
                    cardinality: 'one-to-one',
                    on_delete: undefined,
                    on_update: undefined,
                    tableLevel: false,
                },
                {
                    columns: ['order_id', 'line_no'],
                    refTable: 'order_lines',
                    refColumns: ['order_id', 'line_no'],
                    cardinality: 'many-to-one',
                    on_delete: 'CASCADE',
                    on_update: undefined,
                    tableLevel: true,
                },
            ]);
        });

        test('skips malformed entries and tolerates missing tables', () => {
            expect(tableForeignKeys(undefined)).toEqual([]);
            expect(
                tableForeignKeys({
                    columns: [{ name: 'a', foreign_key: 'x' }],
                    foreign_keys: [null, { columns: [] }, { columns: ['a'] }],
                })
            ).toEqual([]);
        });
    });

    describe('validateYAML', () => {
        test('accepts a composite FK onto a composite primary key', () => {
            const result = validateYAML(schema());
            expect(result.errors).toEqual([]);
            expect(result.warnings).toEqual([]);
        });

        test('reports mismatched column counts', () => {
            const data = schema();
            data.tables.shipments.foreign_keys[0].references.columns = ['order_id'];
            const { valid, errors } = validateYAML(data);
            expect(valid).toBe(false);
            expect(errors).toEqual([
                'Foreign key 1 in "foreign_keys" of table "shipments" has 2 column(s) but references 1',
            ]);
        });

        test('reports missing referenced table, referenced columns and own columns', () => {
            const missingTable = schema();
            missingTable.tables.shipments.foreign_keys[0].references.table = 'nope';
            expect(validateYAML(missingTable).errors).toEqual([
                'Foreign key 1 in "foreign_keys" of table "shipments" references non-existent table "nope"',
            ]);

            const missingColumns = schema();
            missingColumns.tables.shipments.foreign_keys[0].columns = ['order_id', 'line'];
            missingColumns.tables.shipments.foreign_keys[0].references.columns = [
                'order_id',
                'line',
            ];
            expect(validateYAML(missingColumns).errors).toEqual([
                'Foreign key 1 in "foreign_keys" of table "shipments" lists non-existent column "line"',
                'Foreign key 1 in "foreign_keys" of table "shipments" references non-existent column "line" on table "order_lines"',
            ]);
        });

        test('reports malformed lists and entries', () => {
            const notList = schema();
            notList.tables.shipments.foreign_keys = { columns: ['order_id'] };
            expect(validateYAML(notList).errors).toEqual([
                '"foreign_keys" in table "shipments" must be a list',
            ]);

            const badEntry = schema();
            badEntry.tables.shipments.foreign_keys = ['x', { columns: 'order_id' }];
            expect(validateYAML(badEntry).errors).toEqual([
                'Foreign key 1 in "foreign_keys" of table "shipments" must be an object',
                'Foreign key 2 in "foreign_keys" of table "shipments" must have a non-empty "columns" list of column names',
                'Foreign key 2 in "foreign_keys" of table "shipments" is missing a "references" mapping with table and columns',
            ]);
        });

        test('warns about an invalid cardinality', () => {
            const data = schema();
            data.tables.shipments.foreign_keys[0].cardinality = 'lots';
            const { valid, warnings } = validateYAML(data);
            expect(valid).toBe(true);
            expect(warnings).toHaveLength(1);
            expect(warnings[0]).toMatch(/^Invalid cardinality "lots" in foreign key 1/);
        });
    });

    describe('lintSchema', () => {
        test('a composite FK links its tables and has no findings when clean', () => {
            expect(lintSchema(schema())).toEqual([]);
        });

        test('checks each column pair for a missing target or a type mismatch', () => {
            const data = schema();
            data.tables.shipments.columns[2].type = 'VARCHAR(10)';
            data.tables.order_lines.columns.pop();
            data.tables.order_lines.columns.push({ name: 'line', type: 'INT' });
            const findings = lintSchema(data).filter(f => f.code.startsWith('fk-'));
            expect(findings).toEqual([
                {
                    severity: 'error',
                    code: 'fk-missing-column',
                    table: 'shipments',
                    column: 'line_no',
                    message:
                        'shipments.line_no references missing column "line_no" on table "order_lines"',
                },
            ]);

            const mismatch = schema();
            mismatch.tables.shipments.columns[2].type = 'VARCHAR(10)';
            expect(lintSchema(mismatch).map(f => [f.code, f.column])).toEqual([
                ['fk-type-mismatch', 'line_no'],
            ]);
        });

        test('reports a composite FK to a missing table once', () => {
            const data = schema();
            data.tables.shipments.foreign_keys[0].references.table = 'gone';
            const missing = lintSchema(data).filter(f => f.code === 'fk-missing-table');
            expect(missing).toEqual([
                {
                    severity: 'error',
                    code: 'fk-missing-table',
                    table: 'shipments',
                    column: 'order_id',
                    message: 'shipments (order_id, line_no) references missing table "gone"',
                },
            ]);
        });
    });
});

describe('table indexes (#174)', () => {
    const schema = () => ({
        tables: {
            person: {
                columns: [
                    { name: 'id', type: 'INT', primary_key: true },
                    { name: 'first_name', type: 'TEXT' },
                    { name: 'last_name', type: 'TEXT' },
                ],
                indexes: [
                    { columns: ['last_name', 'first_name'], name: 'ix_person_name' },
                    { columns: ['first_name', 'last_name'], unique: true },
                ],
            },
        },
    });

    test('tableIndexes skips malformed entries and tolerates missing tables', () => {
        expect(tableIndexes(undefined)).toEqual([]);
        expect(tableIndexes({ indexes: 'x' })).toEqual([]);
        expect(
            tableIndexes({ indexes: [null, { columns: [] }, { columns: 'a' }, { columns: ['a'] }] })
        ).toEqual([{ columns: ['a'] }]);
    });

    test('validateYAML accepts indexes over existing columns', () => {
        const result = validateYAML(schema());
        expect(result.errors).toEqual([]);
        expect(result.warnings).toEqual([]);
    });

    test('validateYAML reports an index on a column the table does not have', () => {
        const data = schema();
        data.tables.person.indexes[1].columns = ['first_name', 'surname'];
        const { valid, errors } = validateYAML(data);
        expect(valid).toBe(false);
        expect(errors).toEqual([
            'Index 2 in "indexes" of table "person" lists non-existent column "surname"',
        ]);
    });

    test('validateYAML reports malformed lists and entries', () => {
        const notList = schema();
        notList.tables.person.indexes = { columns: ['id'] };
        expect(validateYAML(notList).errors).toEqual([
            '"indexes" in table "person" must be a list',
        ]);

        const badEntry = schema();
        badEntry.tables.person.indexes = ['x', { columns: [] }, { name: 'ix' }];
        expect(validateYAML(badEntry).errors).toEqual([
            'Index 1 in "indexes" of table "person" must be an object',
            'Index 2 in "indexes" of table "person" must have a non-empty "columns" list of column names',
            'Index 3 in "indexes" of table "person" must have a non-empty "columns" list of column names',
        ]);
    });
});

describe('table indexes - unique, name and duplicate names (#174)', () => {
    const data = indexes => ({
        tables: {
            a: { columns: [{ name: 'id', type: 'INT', primary_key: true }], indexes },
            b: {
                columns: [{ name: 'id', type: 'INT', primary_key: true }],
                indexes: [{ columns: ['id'], name: 'ix_id' }],
            },
        },
    });

    test('reports a non-boolean unique and a non-string or empty name', () => {
        expect(validateYAML(data([{ columns: ['id'], unique: 'yes', name: 5 }])).errors).toEqual([
            'Index 1 in "indexes" of table "a" has a "unique" that is not true or false',
            'Index 1 in "indexes" of table "a" has a "name" that is not a non-empty string',
        ]);
        expect(validateYAML(data([{ columns: ['id'], name: '' }])).errors).toEqual([
            'Index 1 in "indexes" of table "a" has a "name" that is not a non-empty string',
        ]);
    });

    test('warns when an index name is used more than once', () => {
        const result = validateYAML(data([{ columns: ['id'], name: 'ix_id' }]));
        expect(result.valid).toBe(true);
        expect(result.warnings).toEqual([
            'Index name "ix_id" is used more than once (a, b); PostgreSQL and SQLite need index names to be unique',
        ]);
        expect(validateYAML(data([{ columns: ['id'], name: 'ix_a' }])).warnings).toEqual([]);
    });
});

describe('enum types (#175)', () => {
    const data = (enums, statusType = 'order_status') => ({
        enums,
        tables: {
            orders: {
                columns: [
                    { name: 'id', type: 'INT', primary_key: true },
                    { name: 'status', type: statusType },
                ],
            },
        },
    });

    test('a column may name a defined enum', () => {
        const result = validateYAML(data({ order_status: ['pending', 'paid'] }));
        expect(result.errors).toEqual([]);
        expect(result.warnings).toEqual([]);
    });

    test('warns about a type that looks like an undefined enum', () => {
        const result = validateYAML(data(undefined));
        expect(result.valid).toBe(true);
        expect(result.warnings).toEqual([
            'Column "status" in table "orders" has type "order_status", which looks like an enum that "enums" does not define',
        ]);
    });

    test('warns about an enum name in the wrong case', () => {
        const result = validateYAML(data({ Mood: ['sad', 'ok'] }, 'mood'));
        expect(result.warnings).toEqual([
            'Column "status" in table "orders" has type "mood"; enum names are case-sensitive — did you mean "Mood"?',
        ]);
    });

    test('does not warn about built-in types', () => {
        for (const type of ['TEXT', 'VARCHAR(20)', 'timestamp_tz', 'DOUBLE PRECISION']) {
            expect(validateYAML(data(undefined, type)).warnings).toEqual([]);
        }
    });

    test('rejects a malformed enums block', () => {
        expect(validateYAML(data(['a'])).errors).toEqual([
            '"enums" must be a mapping of enum names to lists of values',
        ]);
        expect(validateYAML(data({ order_status: [] })).errors).toEqual([
            'Enum "order_status" must be a non-empty list of string values (quote values such as 1 or true)',
        ]);
        expect(validateYAML(data({ order_status: ['a', 1] })).valid).toBe(false);
    });

    test('description must be a string', () => {
        const model = data({ order_status: ['a'] });
        expect(validateYAML({ ...model, description: 'Shop' }).valid).toBe(true);
        expect(validateYAML({ ...model, description: ['x'] }).errors).toEqual([
            '"description" must be a string',
        ]);
    });

    test('enumValues looks an enum up by exact name', () => {
        const enums = { order_status: ['pending'], bad: 'x' };
        expect(enumValues(enums, 'order_status')).toEqual(['pending']);
        expect(enumValues(enums, 'ORDER_STATUS')).toBeNull();
        expect(enumValues(enums, 'bad')).toBeNull();
        expect(enumValues(enums, 'toString')).toBeNull();
        expect(enumValues(undefined, 'order_status')).toBeNull();
    });
});

describe('enum reference warnings - built-in types (#175)', () => {
    const warningsFor = type =>
        validateYAML({
            tables: {
                t: {
                    columns: [
                        { name: 'id', type: 'INT', primary_key: true },
                        { name: 'c', type },
                    ],
                },
            },
        }).warnings;

    test('multi-word types joined with underscores (as Mermaid exports them) do not warn', () => {
        for (const type of [
            'DOUBLE_PRECISION',
            'character_varying',
            'timestamp_with_time_zone',
            'TIME_WITHOUT_TIME_ZONE',
            'bit_varying',
            'int_unsigned',
            'BIGINT_UNSIGNED_ZEROFILL',
            'BINARY_FLOAT',
            'binary_double',
        ]) {
            expect(warningsFor(type)).toEqual([]);
        }
    });

    test('other underscore names still warn', () => {
        expect(warningsFor('order_status')).toHaveLength(1);
        expect(warningsFor('double_trouble')).toHaveLength(1);
    });
});

describe('panToRevealRect', () => {
    const view = { width: 800, height: 600 };

    test('leaves the pan alone when the rect is already visible', () => {
        const pan = { x: 10, y: 20 };
        expect(panToRevealRect(1, pan, { x: 100, y: 100, width: 200, height: 100 }, view)).toEqual(
            pan
        );
    });

    test('pans minimally to reveal a rect past the right/bottom edge', () => {
        const next = panToRevealRect(
            1,
            { x: 0, y: 0 },
            { x: 900, y: 700, width: 100, height: 50 },
            view,
            10
        );
        expect(next).toEqual({ x: 800 - 10 - 1000, y: 600 - 10 - 750 });
    });

    test('pans minimally to reveal a rect past the left/top edge', () => {
        const next = panToRevealRect(
            1,
            { x: 0, y: 0 },
            { x: -300, y: -200, width: 100, height: 50 },
            view,
            10
        );
        expect(next).toEqual({ x: 310, y: 210 });
    });

    test('accounts for zoom and only moves the axis that needs it', () => {
        const next = panToRevealRect(
            2,
            { x: 0, y: 0 },
            { x: 100, y: 50, width: 100, height: 50 },
            view,
            10
        );
        // x: 200..400 visible; y: 100..200 visible
        expect(next).toEqual({ x: 0, y: 0 });
        const off = panToRevealRect(
            2,
            { x: 0, y: 0 },
            { x: 500, y: 50, width: 100, height: 50 },
            view,
            10
        );
        expect(off).toEqual({ x: 800 - 10 - 1200, y: 0 });
    });

    test('aligns the start edge when the rect is larger than the viewport', () => {
        const next = panToRevealRect(
            1,
            { x: 0, y: 0 },
            { x: 500, y: 0, width: 2000, height: 100 },
            view,
            10
        );
        expect(next.x).toBe(10 - 500);
    });
});

describe('displaySettingsFor', () => {
    const prefs = { isDetailedView: true, columnDisplayMode: 'all', maxVisibleColumns: 10 };

    test('uses the preferences when the file sets nothing', () => {
        expect(displaySettingsFor({ tables: {} }, prefs)).toEqual(prefs);
    });

    test('lets the file override only what it sets, without changing the preferences', () => {
        const result = displaySettingsFor({ settings: { column_mode: 'key-ref-only' } }, prefs);
        expect(result).toEqual({ ...prefs, columnDisplayMode: 'key-ref-only' });
        expect(prefs.columnDisplayMode).toBe('all');
    });

    test('ignores invalid values', () => {
        const settings = { detail_mode: 'x', column_mode: 'y', max_visible_columns: -1 };
        expect(displaySettingsFor({ settings }, prefs)).toEqual(prefs);
    });
});

describe('setLayoutBlock', () => {
    const text = '# my schema\ntables:\n  a: # first\n    columns: []\n';

    test('adds rounded positions and keeps the rest of the text', () => {
        const result = setLayoutBlock(text, { a: { x: 1.6, y: -2 } }, jsyaml);
        expect(result.startsWith(text.trimEnd())).toBe(true);
        expect(jsyaml.load(result).layout).toEqual({ positions: { a: { x: 2, y: -2 } } });
    });

    test('replaces an existing block and handles names that need quoting', () => {
        const once = setLayoutBlock(text, { a: { x: 1, y: 1 } }, jsyaml);
        const twice = setLayoutBlock(once, { 'a: b': { x: 5, y: 6 } }, jsyaml);
        expect(jsyaml.load(twice).layout.positions).toEqual({ 'a: b': { x: 5, y: 6 } });
        expect(twice.match(/^layout:/gm)).toHaveLength(1);
    });

    test('removes the block, and saving again gives the same text', () => {
        const saved = setLayoutBlock(text, { a: { x: 1, y: 1 } }, jsyaml);
        const removed = setLayoutBlock(saved, null, jsyaml);
        expect(jsyaml.load(removed)).toEqual(jsyaml.load(text));
        expect(setLayoutBlock(removed, { a: { x: 1, y: 1 } }, jsyaml)).toBe(saved);
    });

    test('leaves text alone that is invalid or cannot be patched', () => {
        const positions = { a: { x: 1, y: 1 } };
        for (const bad of ['a: [', '', '{ tables: { a: { columns: [] } } }']) {
            expect(setLayoutBlock(bad, positions, jsyaml)).toBe(bad);
        }
    });
});

describe('validateYAML layout', () => {
    const withLayout = layout => ({
        tables: { a: { columns: [{ name: 'id', type: 'INT', primary_key: true }] } },
        layout,
    });

    test('accepts positions, including ones for unknown tables', () => {
        expect(validateYAML(withLayout({ positions: { a: { x: 1, y: 2 } } })).valid).toBe(true);
        expect(validateYAML(withLayout({ positions: { z: { x: 1, y: 2 } } })).valid).toBe(true);
        expect(validateYAML(withLayout(null)).valid).toBe(true);
    });

    test('rejects malformed blocks', () => {
        expect(validateYAML(withLayout([])).valid).toBe(false);
        expect(validateYAML(withLayout({ positions: { a: { x: 'left', y: 2 } } })).valid).toBe(
            false
        );
    });
});

test('exportBaseName makes a usable file name', () => {
    expect(exportBaseName('northwind')).toBe('northwind');
    expect(exportBaseName('Sales / EU: v2')).toBe('Sales-EU-v2');
    expect(exportBaseName(' ../ ')).toBe('schema');
    expect(exportBaseName('')).toBe('schema');
});

test('matchLineEndings follows the reference text', () => {
    expect(matchLineEndings('a\nb\r\nc', 'x\r\ny')).toBe('a\r\nb\r\nc');
    expect(matchLineEndings('a\r\nb', 'x\ny')).toBe('a\nb');
    expect(matchLineEndings('a\r\nb', '')).toBe('a\nb');
});

test('sameData ignores the order of keys but not of lists', () => {
    expect(sameData({ a: 1, b: { c: 1, d: 2 } }, { b: { d: 2, c: 1 }, a: 1 })).toBe(true);
    expect(sameData({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameData({ a: 1 }, { a: '1' })).toBe(false);
    expect(sameData(null, {})).toBe(false);
});

describe('showToast (#211)', () => {
    let container;

    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = '<div id="toastContainer"></div>';
        container = document.getElementById('toastContainer');
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('non-error toasts remove themselves after the duration', () => {
        showToast('Saved', 'success', 1000);
        expect(container.querySelectorAll('.toast')).toHaveLength(1);
        jest.advanceTimersByTime(1400);
        expect(container.querySelectorAll('.toast')).toHaveLength(0);
    });

    test('non-error toasts are polite and have no close button', () => {
        showToast('Saved', 'success');
        const toast = container.querySelector('.toast');
        expect(toast.getAttribute('aria-live')).toBe('polite');
        expect(toast.querySelector('button')).toBeNull();
    });

    test('error toasts stay, even with a duration, and are announced assertively', () => {
        showToast('Boom', 'error', 500);
        jest.advanceTimersByTime(60000);
        const toast = container.querySelector('.toast-error');
        expect(toast).not.toBeNull();
        expect(toast.getAttribute('role')).toBe('alert');
        expect(toast.getAttribute('aria-live')).toBe('assertive');
    });

    test('the close button dismisses an error, and dismissing twice is safe', () => {
        showToast('Boom', 'error');
        const toast = container.querySelector('.toast-error');
        const close = toast.querySelector('button.toast-close');
        expect(close.getAttribute('aria-label')).toBeTruthy();
        close.click();
        close.click();
        expect(() => jest.advanceTimersByTime(1000)).not.toThrow();
        expect(container.querySelectorAll('.toast')).toHaveLength(0);
    });

    test('an identical error is not stacked again', () => {
        showToast('Boom', 'error');
        showToast('Boom', 'error');
        expect(container.querySelectorAll('.toast-error')).toHaveLength(1);
    });

    test('the same error can be shown again once dismissed', () => {
        showToast('Boom', 'error');
        container.querySelector('.toast-close').click();
        showToast('Boom', 'error');
        jest.advanceTimersByTime(1000);
        expect(container.querySelectorAll('.toast-error')).toHaveLength(1);
    });

    test('many different errors are capped, dropping the oldest', () => {
        for (let i = 0; i < MAX_ERROR_TOASTS + 3; i++) showToast(`Error ${i}`, 'error');
        jest.advanceTimersByTime(1000);
        const messages = [...container.querySelectorAll('.toast-message')].map(e => e.textContent);
        expect(messages).toHaveLength(MAX_ERROR_TOASTS);
        expect(messages[MAX_ERROR_TOASTS - 1]).toBe(`Error ${MAX_ERROR_TOASTS + 2}`);
        expect(messages).not.toContain('Error 0');
    });

    test('the message is text, never HTML', () => {
        showToast('<img src=x onerror=alert(1)>', 'error');
        const toast = container.querySelector('.toast');
        expect(toast.querySelector('img')).toBeNull();
        expect(toast.querySelector('.toast-message').textContent).toBe(
            '<img src=x onerror=alert(1)>'
        );
    });

    test('does nothing without a container', () => {
        document.body.innerHTML = '';
        expect(() => showToast('x', 'error')).not.toThrow();
    });
});
