// Join path finder: shortest FK path between two tables and the JOIN SQL for it.
// Pure functions with no DOM or module dependencies, so they are easy to test.

// Words that must be quoted when used as a bare identifier
const RESERVED_WORDS = new Set(
    (
        'ALL AND ANY AS ASC BETWEEN BY CASE CHECK COLUMN CONSTRAINT CREATE CROSS DEFAULT ' +
        'DELETE DESC DISTINCT DROP ELSE END EXISTS FOREIGN FROM FULL GRANT GROUP HAVING IN ' +
        'INDEX INNER INSERT INTO IS JOIN KEY LEFT LIKE LIMIT NOT NULL OFFSET ON OR ORDER ' +
        'OUTER PRIMARY REFERENCES RIGHT SELECT SET TABLE THEN TO UNION UNIQUE UPDATE USER ' +
        'USING VALUES WHEN WHERE WITH'
    ).split(' ')
);

/**
 * Shortest join path between two tables over FK edges, ignoring FK direction.
 * Between any pair of tables only the first declared FK is used, so alternative
 * FK columns between the same pair are not explored. Self-references are ignored.
 * @param {Object} tables - The model's `tables` mapping
 * @param {string} fromTable - Table to start from
 * @param {string} toTable - Table to reach
 * @returns {{tables: string[], steps: Object[]}|null} Tables in join order and one
 *     step per JOIN ({from, to, fromColumn, toColumn, fkTable}: `from` is the table
 *     already joined, `fkTable` the side holding the FK); null when there is no path
 */
export function findJoinPath(tables, fromTable, toTable) {
    if (!tables?.[fromTable] || !tables?.[toTable]) return null;
    if (fromTable === toTable) return { tables: [fromTable], steps: [] };

    // Undirected adjacency in declaration order; first FK per table pair wins
    const adjacency = new Map(Object.keys(tables).map(name => [name, []]));
    const seenPairs = new Set();
    Object.entries(tables).forEach(([name, table]) => {
        (table?.columns || []).forEach(col => {
            const fk = col?.foreign_key;
            if (!fk?.table || !fk.column || fk.table === name || !tables[fk.table]) return;
            const pair = JSON.stringify([name, fk.table].sort());
            if (seenPairs.has(pair)) return;
            seenPairs.add(pair);
            const edge = {
                fkTable: name,
                fkColumn: col.name,
                refTable: fk.table,
                refColumn: fk.column,
            };
            adjacency.get(name).push({ table: fk.table, edge });
            adjacency.get(fk.table).push({ table: name, edge });
        });
    });

    // Breadth-first search; parents remember the edge used to reach each table
    const parents = new Map([[fromTable, null]]);
    const queue = [fromTable];
    while (queue.length > 0 && !parents.has(toTable)) {
        const current = queue.shift();
        adjacency.get(current).forEach(({ table, edge }) => {
            if (parents.has(table)) return;
            parents.set(table, { prev: current, edge });
            queue.push(table);
        });
    }
    if (!parents.has(toTable)) return null;

    const steps = [];
    for (let table = toTable; parents.get(table); table = parents.get(table).prev) {
        const { prev, edge } = parents.get(table);
        const prevHoldsFk = edge.fkTable === prev;
        steps.unshift({
            from: prev,
            to: table,
            fromColumn: prevHoldsFk ? edge.fkColumn : edge.refColumn,
            toColumn: prevHoldsFk ? edge.refColumn : edge.fkColumn,
            fkTable: edge.fkTable,
        });
    }
    return { tables: [fromTable, ...steps.map(step => step.to)], steps };
}

/**
 * Double-quote an identifier only when it isn't a plain, non-reserved word.
 * @param {string} name - Table or column name
 * @returns {string} SQL identifier
 */
export function quoteIdentifier(name) {
    const text = String(name);
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(text) && !RESERVED_WORDS.has(text.toUpperCase())) {
        return text;
    }
    return `"${text.replace(/"/g, '""')}"`;
}

/**
 * SELECT … FROM … JOIN … ON … for a path from findJoinPath.
 * @param {Object|null} path - Result of findJoinPath
 * @returns {string} SQL, or '' when there is no path
 */
export function buildJoinSQL(path) {
    if (!path) return '';
    const q = quoteIdentifier;
    const lines = ['SELECT *', `FROM ${q(path.tables[0])}`];
    path.steps.forEach(step => {
        lines.push(
            `JOIN ${q(step.to)} ON ${q(step.from)}.${q(step.fromColumn)} = ${q(step.to)}.${q(step.toColumn)}`
        );
    });
    return `${lines.join('\n')};`;
}
