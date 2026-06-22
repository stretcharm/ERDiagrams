// Deterministic synthetic ER schema generator for layout/routing
// correctness + performance-smoke tests (see GitHub issue #24).
//
// Produces a branching FK tree (branching factor 3) so layering,
// crossing-minimisation and collision resolution all have real work to do.

/**
 * Generate a synthetic schema with the given number of tables.
 * @param {number} tableCount - Number of tables to generate
 * @returns {{tableNames: string[], tablesData: Object, relationships: Array}}
 */
export function generateSyntheticSchema(tableCount) {
    const tableNames = Array.from({ length: tableCount }, (_, i) => `table_${i}`);
    const tablesData = {};
    const relationships = [];

    tableNames.forEach((name, i) => {
        const columns = [
            { name: 'id', type: 'INTEGER', primary_key: true }
        ];

        if (i > 0) {
            const parentIndex = Math.floor((i - 1) / 3);
            const parentName = tableNames[parentIndex];
            columns.push({
                name: `${parentName}_id`,
                type: 'INTEGER',
                foreign_key: { table: parentName, column: 'id', cardinality: 'many-to-one' }
            });
            relationships.push({ from: name, to: parentName, cardinality: 'many-to-one' });
        }

        // A few extra plain columns so dimension estimation has real content.
        columns.push(
            { name: 'name', type: 'VARCHAR(255)' },
            { name: 'created_date', type: 'DATETIME' }
        );

        tablesData[name] = { description: `Synthetic table ${i}`, columns };
    });

    return { tableNames, tablesData, relationships };
}
