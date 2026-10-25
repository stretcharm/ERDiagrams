// Tests for PlantUML exporter

import fs from 'fs';
import path from 'path';
import { PlantUmlConverter } from '../js/plantuml.js';

const jsyaml = require('js-yaml');

describe('PlantUmlConverter', () => {
    let converter;

    beforeEach(() => {
        converter = new PlantUmlConverter();
    });

    const schema = {
        tables: {
            users: {
                description: 'App users',
                columns: [
                    { name: 'email', type: 'VARCHAR(255)', unique: true, not_null: true },
                    { name: 'id', type: 'INTEGER', primary_key: true },
                    { name: 'nick', type: 'TEXT' },
                ],
            },
            orders: {
                columns: [
                    { name: 'id', type: 'INTEGER', primary_key: true },
                    {
                        name: 'user_id',
                        type: 'INTEGER',
                        foreign_key: { table: 'users', column: 'id', cardinality: 'many-to-one' },
                    },
                ],
            },
        },
    };

    test('wraps output in @startuml/@enduml', () => {
        const { text, warnings } = converter.toPlantUml(schema);
        expect(text.startsWith('@startuml\n')).toBe(true);
        expect(text.trimEnd().endsWith('@enduml')).toBe(true);
        expect(warnings).toEqual([]);
    });

    test('writes entities with PK above separator, mandatory stars and stereotypes', () => {
        const { text } = converter.toPlantUml(schema);
        expect(text).toContain(
            [
                'entity users {',
                '    * id : INTEGER <<PK>>',
                '    --',
                '    * email : VARCHAR(255) <<UK>>',
                '    nick : TEXT',
                '}',
            ].join('\n')
        );
        expect(text).toContain('    user_id : INTEGER <<FK>>');
    });

    test('maps cardinalities with the FK table on the left', () => {
        const make = cardinality => ({
            tables: {
                a: {
                    columns: [
                        {
                            name: 'b_id',
                            type: 'INT',
                            foreign_key: { table: 'b', column: 'id', cardinality },
                        },
                    ],
                },
                b: { columns: [{ name: 'id', type: 'INT', primary_key: true }] },
            },
        });
        const rel = c => converter.toPlantUml(make(c)).text;
        expect(rel('many-to-one')).toContain('a }o--|| b : b_id');
        expect(rel('one-to-many')).toContain('a ||--o{ b : b_id');
        expect(rel('one-to-one')).toContain('a ||--|| b : b_id');
        expect(rel('many-to-many')).toContain('a }o--o{ b : b_id');
        expect(rel(undefined)).toContain('a }o--|| b : b_id');
    });

    test('puts tables in packages, first group only; ungrouped at top level', () => {
        const data = {
            tables: {
                a: { columns: [{ name: 'id', type: 'INT' }] },
                b: { columns: [{ name: 'id', type: 'INT' }] },
                c: { columns: [{ name: 'id', type: 'INT' }] },
            },
            groups: {
                g1: { name: 'First "Group"', tables: ['a', 'b'], color: '#fff' },
                g2: { name: 'Second', tables: ['b', 'missing'] },
            },
        };
        const { text, warnings } = converter.toPlantUml(data);
        expect(text).toContain('package "First \'Group\'" {\n    entity a {');
        expect(text.match(/entity b \{/g)).toHaveLength(1);
        expect(text).not.toContain('package "Second"');
        expect(text.indexOf('entity c {')).toBeGreaterThan(text.indexOf('package'));
        expect(text).toMatch(/\}\n\nentity c \{/);
        expect(warnings.join(' ')).toContain('group colors');
    });

    test('aliases names PlantUML cannot take bare, including keywords', () => {
        const data = {
            tables: {
                'weird name': {
                    columns: [
                        { name: 'id', type: 'INT', primary_key: true },
                        { name: 'x', foreign_key: { table: 'class', column: 'id' } },
                    ],
                },
                class: { columns: [{ name: 'id', type: 'INT', primary_key: true }] },
            },
        };
        const { text } = converter.toPlantUml(data);
        expect(text).toContain('entity "weird name" as e_1 {');
        expect(text).toContain('entity "class" as e_2 {');
        expect(text).toContain('e_1 }o--|| e_2 : x');
    });

    test('emits table description as a single-line note', () => {
        const { text } = converter.toPlantUml({
            tables: {
                t: { description: 'line one\nline two', columns: [{ name: 'id' }] },
            },
        });
        expect(text).toContain('note right of t : line one line two');
        expect(text).toContain('    id\n');
    });

    test('warns about unsupported features and skips unknown FK targets', () => {
        const { text, warnings } = converter.toPlantUml({
            settings: { detail_mode: 'simple' },
            views: { v: { tables: ['t'] } },
            tables: {
                t: {
                    columns: [
                        { name: 'id', description: 'pk', default: 1, auto_increment: true },
                        {
                            name: 'g',
                            foreign_key: { table: 'nope', column: 'id', on_delete: 'CASCADE' },
                        },
                    ],
                },
            },
        });
        const all = warnings.join(' | ');
        expect(all).toContain('settings');
        expect(all).toContain('views');
        expect(all).toContain('column descriptions');
        expect(all).toContain('default values');
        expect(all).toContain('auto_increment');
        expect(all).toContain('on_delete/on_update');
        expect(all).toContain('t.g → nope');
        expect(text).not.toContain('nope');
    });

    test('exports sample_er.yml with balanced braces and one relationship per FK', () => {
        const data = jsyaml.load(
            fs.readFileSync(path.join(process.cwd(), 'sample_er.yml'), 'utf8')
        );
        const { text } = converter.toPlantUml(data);
        const body = text.replace(/^\S+ \S+ \S+ : .*$/gm, '');
        expect(body.match(/\{/g)).toHaveLength(body.match(/\}/g).length);
        const fkCount = Object.values(data.tables)
            .flatMap(t => t.columns)
            .filter(c => c.foreign_key).length;
        expect(text.match(/^\S+ (\}o--\|\||\|\|--o\{|\|\|--\|\||\}o--o\{) \S+ : /gm)).toHaveLength(
            fkCount
        );
    });
});

describe('PlantUmlConverter composite foreign keys (#173)', () => {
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

    test('writes a composite FK as one relationship and marks its columns FK', () => {
        const { text } = new PlantUmlConverter().toPlantUml(compositeSchema);
        expect(text).toContain('    order_id : INT <<FK>>');
        expect(text).toContain('    line_no : INT <<FK>>');
        expect(text.match(/shipments \}o--\|\| order_lines/g)).toHaveLength(1);
        expect(text).toContain('shipments }o--|| order_lines : order_id, line_no');
    });
});
