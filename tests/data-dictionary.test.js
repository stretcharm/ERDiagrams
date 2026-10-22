// Tests for the data dictionary exporter

import fs from 'fs';
import path from 'path';
import { DataDictionaryGenerator } from '../js/data-dictionary.js';

const jsyaml = require('js-yaml');

describe('DataDictionaryGenerator', () => {
    let generator;

    beforeEach(() => {
        generator = new DataDictionaryGenerator();
    });

    const schema = {
        groups: {
            core: { name: 'Core', tables: ['users', 'orders'] },
            extra: { name: 'Extra', tables: ['orders', 'tags'] },
        },
        tables: {
            users: {
                description: 'App users',
                columns: [
                    { name: 'id', type: 'INTEGER', primary_key: true },
                    { name: 'email', type: 'VARCHAR(255)', not_null: true, description: 'Login' },
                    { name: 'nick', type: 'TEXT', default: 'anon' },
                ],
            },
            orders: {
                columns: [
                    { name: 'id', type: 'INTEGER', primary_key: true },
                    {
                        name: 'user_id',
                        type: 'INTEGER',
                        foreign_key: { table: 'users', column: 'id', cardinality: 'one-to-one' },
                    },
                ],
            },
            tags: { columns: [{ name: 'id', type: 'INTEGER', primary_key: true }] },
            audit: { columns: [{ name: 'id', type: 'INTEGER' }] },
        },
    };

    test('markdown groups tables, listing multi-group tables under the first', () => {
        const { text } = generator.toMarkdown(schema);
        expect(text).toContain('## Core');
        expect(text).toContain('## Extra');
        expect(text).toContain('## Other tables');
        expect(text.match(/### orders/g)).toHaveLength(1);
        expect(text.indexOf('## Core')).toBeLessThan(text.indexOf('### orders'));
        expect(text.indexOf('### orders')).toBeLessThan(text.indexOf('## Extra'));
        expect(text.indexOf('### audit')).toBeGreaterThan(text.indexOf('## Other tables'));
    });

    test('uses a single "Tables" section when there are no groups', () => {
        const { text } = generator.toMarkdown({ tables: schema.tables });
        expect(text).toContain('## Tables');
        expect(text).not.toContain('Other tables');
    });

    test('derives key, nullable and references columns', () => {
        const { text } = generator.toMarkdown(schema);
        expect(text).toContain('| id | INTEGER | PK | No |  |  |  |');
        expect(text).toContain('| email | VARCHAR(255) |  | No |  |  | Login |');
        expect(text).toContain('| nick | TEXT |  | Yes | anon |  |  |');
        expect(text).toContain('| user\\_id | INTEGER | FK | Yes |  | users.id (one-to-one) |  |');
    });

    test('table of contents links match anchors', () => {
        const { text } = generator.toMarkdown(schema);
        expect(text).toContain('[users](#table-users)');
        expect(text).toContain('<a id="table-users"></a>');
    });

    test('anchors are unique when names collapse to the same slug', () => {
        const { text } = generator.toMarkdown({
            tables: { 'a b': { columns: [] }, 'a-b': { columns: [] } },
        });
        expect(text).toContain('<a id="table-a-b"></a>');
        expect(text).toContain('<a id="table-a-b-2"></a>');
    });

    test('markdown escapes pipes and newlines inside cells', () => {
        const { text } = generator.toMarkdown({
            tables: {
                t: {
                    columns: [{ name: 'a|b', type: 'X', description: 'line1\nline2 | more' }],
                },
            },
        });
        expect(text).toContain('| a\\|b | X |  | Yes |  |  | line1<br>line2 \\| more |');
    });

    test('html is a complete document with dark-mode support', () => {
        const { text } = generator.toHtml(schema);
        expect(text.startsWith('<!DOCTYPE html>')).toBe(true);
        expect(text).toContain('</html>');
        expect(text).toContain('prefers-color-scheme: dark');
        expect(text).toContain('<section id="table-users">');
        expect(text).toContain('<a href="#table-users">users.id (one-to-one)</a>');
    });

    test('html escapes all user text', () => {
        const evil = '<script>alert(1)</script>';
        const { text } = generator.toHtml({
            groups: { g: { name: evil, tables: [evil] } },
            tables: {
                [evil]: {
                    description: evil,
                    columns: [{ name: evil, type: evil, description: '"><img src=x>' }],
                },
            },
        });
        expect(text).not.toContain('<script>');
        expect(text).not.toContain('<img');
        expect(text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    });

    test('handles empty schemas and tables without columns', () => {
        expect(generator.toMarkdown({ tables: {} }).text).toContain('No tables.');
        expect(generator.toHtml({}).text).toContain('No tables.');
        expect(generator.toMarkdown({ tables: { t: {} } }).text).toContain('No columns.');
    });

    test('sample_er.yml output includes every table and column', () => {
        const data = jsyaml.load(
            fs.readFileSync(path.join(process.cwd(), 'sample_er.yml'), 'utf8')
        );
        const md = generator.toMarkdown(data).text;
        const html = generator.toHtml(data).text;
        for (const [name, table] of Object.entries(data.tables)) {
            expect(md).toContain(`### ${name.replace(/[_*]/g, '\\$&')}`);
            expect(html).toContain(`<h3>${name}</h3>`);
            for (const col of table.columns) {
                expect(html).toContain(`<td>${col.name}</td>`);
                expect(md).toContain(`| ${col.name.replace(/[_*]/g, '\\$&')} |`);
            }
        }
    });
});

describe('DataDictionaryGenerator composite foreign keys (#173)', () => {
    const compositeSchema = {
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
    };

    test('marks each composite FK column as FK with the column it references', () => {
        const md = new DataDictionaryGenerator().toMarkdown(compositeSchema).text;
        expect(md).toContain(
            '| order\\_id | INT | FK | Yes |  | order\\_lines.order\\_id (many-to-one, composite) |  |'
        );
        expect(md).toContain(
            '| line\\_no | INT | FK | Yes |  | order\\_lines.line\\_no (many-to-one, composite) |  |'
        );
        const html = new DataDictionaryGenerator().toHtml(compositeSchema).text;
        expect(html).toContain(
            '<td><a href="#table-order-lines">order_lines.line_no (many-to-one, composite)</a></td>'
        );
    });
});

describe('DataDictionaryGenerator - indexes (#174)', () => {
    const data = {
        tables: {
            person: {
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
            plain: { columns: [{ name: 'id', type: 'INT', primary_key: true }] },
        },
    };

    test("lists each table's indexes below its columns in Markdown", () => {
        const { text } = new DataDictionaryGenerator().toMarkdown(data);
        expect(text).toContain(
            '| last\\_name | TEXT |  | Yes |  |  |  |\n\n' +
                '**Indexes**\n\n' +
                '- ix\\_person\\_name: (last\\_name, first\\_name)\n' +
                '- (first\\_name), unique\n'
        );
        expect(text.match(/\*\*Indexes\*\*/g)).toHaveLength(1);
    });

    test("lists each table's indexes in HTML", () => {
        const { text } = new DataDictionaryGenerator().toHtml(data);
        expect(text).toContain(
            '</table>\n<p><strong>Indexes</strong></p>\n' +
                '<ul><li>ix_person_name: (last_name, first_name)</li><li>(first_name), unique</li></ul>\n' +
                '</section>'
        );
        expect(text.match(/<strong>Indexes<\/strong>/g)).toHaveLength(1);
    });
});
