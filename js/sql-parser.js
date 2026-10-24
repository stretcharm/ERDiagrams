// SQL DDL Parser for ER Diagram Viewer
// Parses CREATE TABLE, ALTER TABLE, CREATE INDEX and CREATE TYPE ... AS ENUM statements
// into the YAML schema format used by the diagram tool.

// One identifier part: "quoted", `quoted`, [bracketed] or a bare word.
const ID_PART = String.raw`(?:"[^"]+"|\`[^\`]+\`|\[[^\]]+\]|[\w$#@]+)`;
// Optionally schema-qualified identifier (a.b, "a"."b c", [dbo].[T]).
const ID = `${ID_PART}(?:\\s*\\.\\s*${ID_PART})*`;
// Optional "CONSTRAINT <name>" prefix of a table-level constraint.
const CONSTRAINT_PREFIX = `(?:CONSTRAINT\\s+${ID_PART}\\s+)?`;
// Table-level FOREIGN KEY (cols) REFERENCES table [(cols)]; the referenced column list is optional.
const FK_RE = new RegExp(
    `FOREIGN\\s+KEY\\s*\\(([^)]+)\\)\\s*REFERENCES\\s+(${ID})\\s*(?:\\(([^)]+)\\))?`,
    'gi'
);
// CREATE [GLOBAL|LOCAL] [TEMP|TEMPORARY|UNLOGGED] TABLE
const CREATE_TABLE = String.raw`CREATE\s+(?:(?:(?:GLOBAL\s+|LOCAL\s+)?(?:TEMP|TEMPORARY)|UNLOGGED)\s+)?TABLE`;

/**
 * SQL DDL Parser class
 * Converts SQL DDL statements into the app's YAML-compatible schema object.
 */
export class SQLParser {
    constructor() {
        this.tables = {};
        this.pendingForeignKeys = [];
        this.pendingKeys = [];
        this.pendingIndexes = [];
        this.enums = {};
        this.enumKeys = {};
        this.dialect = null;
    }

    /**
     * Parse a full SQL DDL string into a schema object.
     * @param {string} sql - Raw SQL DDL text
     * @returns {{ tables: Object, enums: Object, dialect: string, errors: string[] }}
     */
    parse(sql) {
        this.tables = {};
        this.pendingForeignKeys = [];
        this.pendingKeys = [];
        this.pendingIndexes = [];
        this.enums = {};
        this.enumKeys = {};
        this.dialect = null;
        const errors = [];

        // Normalise line endings
        const normalised = sql.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

        // Detect dialect from syntax clues
        this.dialect = this.detectDialect(normalised);

        // Strip block comments /* ... */
        const noBlockComments = normalised.replace(/\/\*[\s\S]*?\*\//g, '');

        // SQL Server batch separators: a line consisting only of GO
        const noGo = noBlockComments.replace(/^[ \t]*GO[ \t]*$/gim, ';');

        // psql meta-commands (\set, \copy, \i ...) end at the line break, not a semicolon
        const noMeta = noGo.replace(/^[ \t]*\\.*$/gm, '');

        // Split into statements on semicolons (respecting parentheses)
        const statements = this.splitStatements(noMeta);

        for (const raw of statements) {
            const stmt = raw.trim();
            if (!stmt) continue;

            try {
                if (new RegExp(`^\\s*${CREATE_TABLE}`, 'i').test(stmt)) {
                    this.parseCreateTable(stmt);
                } else if (/^\s*ALTER\s+TABLE/i.test(stmt)) {
                    this.parseAlterTable(stmt);
                } else if (/^\s*CREATE\s+(UNIQUE\s+)?(?:(?:NON)?CLUSTERED\s+)?INDEX/i.test(stmt)) {
                    this.parseCreateIndex(stmt);
                } else if (/^\s*CREATE\s+TYPE\s/i.test(stmt)) {
                    this.parseCreateType(stmt);
                }
                // Silently ignore other statement types (DROP, INSERT, etc.)
            } catch (e) {
                errors.push(
                    `Error parsing statement: ${e.message}\n  → ${stmt.substring(0, 120)}...`
                );
            }
        }

        // Apply deferred key constraints, then foreign keys (an FK without a column list
        // resolves to a primary key that may have been added by ALTER TABLE)
        this.applyPendingKeys(errors);
        this.applyPendingIndexes(errors);
        this.applyPendingForeignKeys(errors);
        this.applyEnumTypes();

        return {
            tables: this.tables,
            enums: this.enums,
            dialect: this.dialect || 'postgresql',
            errors,
        };
    }

    // ──────────────────────────────────────────────
    // Dialect detection
    // ──────────────────────────────────────────────

    /**
     * Guess the SQL dialect from syntax hints.
     * @param {string} sql
     * @returns {string} 'postgresql' | 'mysql' | 'sqlite'
     */
    detectDialect(sql) {
        const upper = sql.toUpperCase();
        if (
            /\bSERIAL\b/.test(upper) ||
            /\bGENERATED\s+(ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY\b/.test(upper)
        ) {
            return 'postgresql';
        }
        if (/\bAUTO_INCREMENT\b/.test(upper) || /\bENGINE\s*=/.test(upper)) {
            return 'mysql';
        }
        if (
            /\bAUTOINCREMENT\b/.test(upper) ||
            /\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/.test(upper)
        ) {
            return 'sqlite';
        }
        return 'postgresql'; // default
    }

    // ──────────────────────────────────────────────
    // Statement splitting
    // ──────────────────────────────────────────────

    /**
     * Split SQL text into individual statements, respecting parentheses.
     * @param {string} sql
     * @returns {string[]}
     */
    splitStatements(sql) {
        const statements = [];
        let current = '';
        let depth = 0;
        let closer = null; // closing char of the quote we are inside ('', "", ``, [])
        let inLineComment = false;

        for (let i = 0; i < sql.length; i++) {
            const ch = sql[i];
            const next = sql[i + 1];

            // Line comments
            if (!closer && ch === '-' && next === '-') {
                inLineComment = true;
                continue;
            }
            if (inLineComment) {
                if (ch === '\n') {
                    inLineComment = false;
                    current += ' ';
                }
                continue;
            }

            // String literals and quoted identifiers
            if (closer) {
                if (ch === closer) closer = null;
            } else if (ch === "'" || ch === '"' || ch === '`' || this.isBracketIdentifier(sql, i)) {
                closer = ch === '[' ? ']' : ch;
            } else {
                if (ch === '(') depth++;
                else if (ch === ')') depth--;
                else if (ch === ';' && depth === 0) {
                    statements.push(current.trim());
                    current = '';
                    continue;
                }
            }

            current += ch;
        }

        if (current.trim()) {
            statements.push(current.trim());
        }

        return statements;
    }

    // ──────────────────────────────────────────────
    // CREATE TABLE
    // ──────────────────────────────────────────────

    /**
     * Parse a CREATE TABLE statement.
     * @param {string} stmt
     */
    parseCreateTable(stmt) {
        // Extract table name
        const nameMatch = stmt.match(
            new RegExp(`${CREATE_TABLE}\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${ID})`, 'i')
        );
        if (!nameMatch) throw new Error('Could not extract table name');

        // Strip schema prefix (public.users → users)
        const tableName = this.tableNameOf(nameMatch[1]);

        // A partition (CREATE TABLE child PARTITION OF parent ...) has no columns of its own
        if (/^\s*PARTITION\s+OF\b/i.test(stmt.slice(nameMatch.index + nameMatch[0].length))) {
            return;
        }

        // Extract the column/constraint block between first ( after the name and last )
        const bodyStart = stmt.indexOf('(', nameMatch.index + nameMatch[0].length);
        const bodyEnd = bodyStart === -1 ? -1 : this.findClosingParen(stmt, bodyStart);
        if (bodyStart === -1 || bodyEnd === -1)
            throw new Error('Malformed CREATE TABLE — missing parentheses');

        const body = stmt.substring(bodyStart + 1, bodyEnd);
        const parts = this.splitTopLevel(body, ',');

        const columns = [];
        const tablePKs = [];
        const tableUniqueConstraints = [];

        for (const part of parts) {
            const trimmed = part.trim();
            if (!trimmed) continue;

            // Table-level PRIMARY KEY
            if (new RegExp(`^${CONSTRAINT_PREFIX}PRIMARY\\s+KEY`, 'i').test(trimmed)) {
                const pkCols = this.extractColumnList(trimmed);
                tablePKs.push(...pkCols);
                continue;
            }

            // Table-level FOREIGN KEY
            if (new RegExp(`^${CONSTRAINT_PREFIX}FOREIGN\\s+KEY`, 'i').test(trimmed)) {
                this.parseTableForeignKey(trimmed, tableName);
                continue;
            }

            // Table-level UNIQUE
            if (
                new RegExp(
                    `^${CONSTRAINT_PREFIX}UNIQUE(\\s+(KEY|INDEX|(NON)?CLUSTERED)(\\s+[^\\s(]+)?)?(\\s+USING\\s+\\w+)?(\\s+NULLS\\s+(NOT\\s+)?DISTINCT)?\\s*\\(`,
                    'i'
                ).test(trimmed)
            ) {
                // A composite UNIQUE makes the combination unique, not each column: a unique index
                const uniqCols = this.extractColumnList(trimmed);
                if (uniqCols.length === 1) tableUniqueConstraints.push(...uniqCols);
                else this.pushIndex(trimmed, tableName, uniqCols, true);
                continue;
            }

            // Table-level CHECK
            if (new RegExp(`^${CONSTRAINT_PREFIX}CHECK\\s*\\(`, 'i').test(trimmed)) {
                continue; // skip CHECK constraints for now
            }

            // Table-level KEY/INDEX (MySQL): not a column definition. Requires an optional
            // index name and USING / [NON]CLUSTERED, then a column list starting with an
            // identifier or a functional "((", so a column named `key` (e.g.
            // `key VARCHAR(100)`) is not mistaken for one.
            if (
                new RegExp(
                    `^${CONSTRAINT_PREFIX}(KEY|INDEX|FULLTEXT(\\s+KEY|\\s+INDEX)?|SPATIAL(\\s+KEY|\\s+INDEX)?)\\s+(\\S+\\s*)?((USING\\s+\\w+|(NON)?CLUSTERED)\\s*)?\\(\\s*[A-Za-z_\`"[(]`,
                    'i'
                ).test(trimmed)
            ) {
                // FULLTEXT / SPATIAL indexes have no equivalent in the schema
                if (/^(KEY|INDEX)\b/i.test(trimmed)) {
                    this.pushIndex(trimmed, tableName, this.extractColumnList(trimmed), false);
                }
                continue;
            }

            // Otherwise it's a column definition
            const column = this.parseColumnDef(trimmed, tableName);
            if (column) columns.push(column);
        }

        // Apply table-level PKs
        tablePKs.forEach(pkName => {
            const col = columns.find(c => c.name.toLowerCase() === pkName.toLowerCase());
            if (col) col.primary_key = true;
        });

        // Apply table-level UNIQUEs
        tableUniqueConstraints.forEach(uqName => {
            const col = columns.find(c => c.name.toLowerCase() === uqName.toLowerCase());
            if (col) col.unique = true;
        });

        // Extract description from preceding comment if present
        const description = this.extractTableComment(stmt, tableName);

        this.tables[tableName] = { columns };
        if (description) {
            this.tables[tableName].description = description;
        }
    }

    /**
     * Parse a single column definition.
     * @param {string} def - Column definition text
     * @param {string} tableName
     * @returns {Object|null}
     */
    parseColumnDef(def, tableName) {
        // Tokenise: first token is name, rest is type + constraints
        const tokens = this.tokenise(def);
        if (tokens.length < 2) return null;

        const name = this.unquote(tokens[0]);
        const upper = def.toUpperCase();

        // Determine type; a MySQL ENUM('a', 'b') becomes an enum named <table>_<column>
        const enumType = tokens
            .slice(1)
            .join(' ')
            .match(/^ENUM\s*(\(.*)/is);
        let type = enumType
            ? this.addInlineEnum(`${tableName}_${name}`, this.enumLiterals(enumType[1]))
            : this.extractType(tokens.slice(1), upper).replace(/^\[(\w+)\]/, '$1');

        const column = { name, type };

        // Inline PRIMARY KEY
        if (/\bPRIMARY\s+KEY\b/i.test(upper)) {
            column.primary_key = true;
        }

        // NOT NULL
        if (/\bNOT\s+NULL\b/i.test(upper)) {
            column.not_null = true;
        }

        // UNIQUE
        if (/\bUNIQUE\b/i.test(upper)) {
            column.unique = true;
        }

        // AUTO_INCREMENT / SERIAL / AUTOINCREMENT / IDENTITY
        if (
            /\bAUTO_INCREMENT\b/i.test(upper) ||
            /\bAUTOINCREMENT\b/i.test(upper) ||
            /\bIDENTITY\s*\(/i.test(upper) ||
            /\bSERIAL\b/i.test(type.toUpperCase()) ||
            /\bBIGSERIAL\b/i.test(type.toUpperCase()) ||
            /\bSMALLSERIAL\b/i.test(type.toUpperCase()) ||
            /\bGENERATED\s+(ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY\b/i.test(upper)
        ) {
            column.auto_increment = true;
            // Normalise SERIAL types to INTEGER
            if (/^(BIG)?SERIAL$/i.test(type)) {
                type = /^BIG/i.test(type) ? 'BIGINT' : 'INTEGER';
                column.type = type;
            }
            if (/^SMALLSERIAL$/i.test(type)) {
                type = 'SMALLINT';
                column.type = type;
            }
        }

        // DEFAULT
        const defaultValue = this.extractDefault(def);
        if (defaultValue) {
            // Keep the quotes on strings that would otherwise read back as an expression
            column.default = defaultValue.replace(/^'(.*)'$/s, (literal, text) =>
                /^(null|current_\w+|localtime(stamp)?)$|\(/i.test(text)
                    ? literal
                    : text.replace(/''/g, "'")
            );
        }

        // Inline REFERENCES (foreign key)
        const refMatch = def.match(
            new RegExp(`\\bREFERENCES\\s+(${ID})(?:\\s*\\(\\s*(${ID_PART})\\s*\\))?`, 'i')
        );
        if (refMatch) {
            const onDelete = def.match(
                /\bON\s+DELETE\s+(CASCADE|RESTRICT|NO\s+ACTION|SET\s+NULL|SET\s+DEFAULT)\b/i
            );
            const onUpdate = def.match(
                /\bON\s+UPDATE\s+(CASCADE|RESTRICT|NO\s+ACTION|SET\s+NULL|SET\s+DEFAULT)\b/i
            );

            // Without a column list the target's primary key is used, resolved once all tables are known
            this.pendingForeignKeys.push({
                tableName,
                columns: [name],
                refTable: this.tableNameOf(refMatch[1]),
                refColumns: refMatch[2] ? [this.unquote(refMatch[2])] : undefined,
                onDelete: onDelete ? onDelete[1].toUpperCase() : undefined,
                onUpdate: onUpdate ? onUpdate[1].toUpperCase() : undefined,
            });
        }

        return column;
    }

    /**
     * Extract the SQL type from tokens.
     * Handles types like VARCHAR(255), DECIMAL(10,2), DOUBLE PRECISION, etc.
     * @param {string[]} tokens
     * @param {string} upper - Uppercased full definition
     * @returns {string}
     */
    extractType(tokens, upper) {
        if (!tokens.length) return 'TEXT';

        let type = tokens[0];

        // Handle compound types: DOUBLE PRECISION, CHARACTER VARYING, etc.
        const compoundTypes = [
            'DOUBLE PRECISION',
            'CHARACTER VARYING',
            'TIMESTAMP WITH TIME ZONE',
            'TIMESTAMP WITHOUT TIME ZONE',
            'TIME WITH TIME ZONE',
            'TIME WITHOUT TIME ZONE',
            'LONG TEXT',
            'TINY INT',
            'SMALL INT',
            'BIG INT',
            'MEDIUM INT',
        ];

        for (const compound of compoundTypes) {
            if (upper.includes(compound)) {
                // Map to simpler type names
                const mapping = {
                    'DOUBLE PRECISION': 'DOUBLE PRECISION',
                    'CHARACTER VARYING': 'VARCHAR',
                    'TIMESTAMP WITH TIME ZONE': 'TIMESTAMPTZ',
                    'TIMESTAMP WITHOUT TIME ZONE': 'TIMESTAMP',
                    'TIME WITH TIME ZONE': 'TIMETZ',
                    'TIME WITHOUT TIME ZONE': 'TIME',
                };
                type = mapping[compound] || compound;

                // Keep a length/precision such as (255) or (10,2) after or inside the compound words
                const head = tokens.slice(0, compound.split(' ').length + 1).join(' ');
                const length = head.match(/\(\s*\d+\s*(?:,\s*\d+\s*)?\)/);
                if (length) type += length[0].replace(/\s+/g, '');
                break;
            }
        }

        // If the next token is a parenthesised expression, attach it
        if (tokens.length > 1 && tokens[1].startsWith('(')) {
            type += tokens[1];
        } else {
            // Check if type itself ends with (N) or (N,M) already
            // (happens when tokeniser keeps it together)
        }

        // Clean up: remove trailing constraints that got attached
        type = type
            .replace(
                /\b(NOT|NULL|DEFAULT|PRIMARY|UNIQUE|REFERENCES|CHECK|CONSTRAINT|AUTO_INCREMENT|AUTOINCREMENT|GENERATED)\b.*/i,
                ''
            )
            .trim();

        return type || 'TEXT';
    }

    // ──────────────────────────────────────────────
    // ALTER TABLE
    // ──────────────────────────────────────────────

    /**
     * Parse an ALTER TABLE statement (foreign key, primary key and unique constraints).
     * @param {string} stmt
     */
    parseAlterTable(stmt) {
        const tableMatch = stmt.match(new RegExp(`ALTER\\s+TABLE\\s+(?:ONLY\\s+)?(${ID})`, 'i'));
        if (!tableMatch) return;

        const tableName = this.tableNameOf(tableMatch[1]);

        // One ALTER TABLE can hold several comma-separated clauses (MySQL / Postgres)
        const clauses = this.splitTopLevel(stmt, ',');

        for (const clause of clauses) {
            // ADD CONSTRAINT ... FOREIGN KEY
            this.parseTableForeignKey(clause, tableName);

            // ADD [CONSTRAINT x] PRIMARY KEY (...) / UNIQUE [KEY|INDEX] [name] (...), and
            // MySQL's ADD KEY|INDEX [name] (...)
            const keyMatch = clause.match(
                new RegExp(
                    `\\bADD\\s+(?:CONSTRAINT\\s+(${ID_PART})\\s+)?(PRIMARY\\s+KEY|UNIQUE(?:\\s+(?:KEY|INDEX))?|KEY|INDEX)\\b(?:\\s+(?:NON)?CLUSTERED)?(?:\\s+(?!USING\\b)(${ID_PART}))?(?:\\s+USING\\s+\\w+)?\\s*\\((?=\\s*[A-Za-z_\`"[])`,
                    'i'
                )
            );
            if (keyMatch) {
                const kind = /^PRIMARY/i.test(keyMatch[2])
                    ? 'primary_key'
                    : /^UNIQUE/i.test(keyMatch[2])
                      ? 'unique'
                      : 'index';
                const name = keyMatch[1] || keyMatch[3];
                this.pendingKeys.push({
                    tableName,
                    kind,
                    columns: this.extractColumnList(
                        clause.slice(keyMatch.index + keyMatch[0].length - 1)
                    ),
                    name: name && this.unquote(name),
                });
            }
        }
    }

    // ──────────────────────────────────────────────
    // Enum types
    // ──────────────────────────────────────────────

    /**
     * Parse a PostgreSQL CREATE TYPE name AS ENUM ('a', 'b'). Other kinds of type (composite,
     * range, domain) have no equivalent in the schema and are ignored.
     * @param {string} stmt
     */
    parseCreateType(stmt) {
        const match = stmt.match(
            new RegExp(`^\\s*CREATE\\s+TYPE\\s+(${ID})\\s+AS\\s+ENUM\\s*\\(`, 'i')
        );
        if (!match) return;
        const name = this.tableNameOf(match[1]);
        this.enums[name] = this.enumLiterals(stmt.slice(match.index + match[0].length - 1));
        this.enumKeys[name] = this.foldedName(match[1]);
    }

    /**
     * The name PostgreSQL stores for a possibly qualified identifier's last part: a quoted
     * name as written, an unquoted one in lower case.
     * @param {string} qualified
     * @returns {string}
     */
    foldedName(qualified) {
        const parts = qualified.match(new RegExp(ID_PART, 'g'));
        const last = parts[parts.length - 1];
        return /^["`[]/.test(last) ? this.unquote(last) : last.toLowerCase();
    }

    /**
     * Read an enum's ('a', 'it''s', ...) value list.
     * @param {string} text - Text starting at the list's "("
     * @returns {string[]} The values, unquoted
     */
    enumLiterals(text) {
        const close = this.findClosingParen(text, 0);
        if (close === -1) throw new Error('Malformed ENUM value list');
        const values = this.splitTopLevel(text.slice(1, close), ',').map(item => {
            const literal = item.match(/^[EN]?'((?:[^']|'')*)'$/is);
            if (!literal) throw new Error(`Unsupported ENUM value ${item}`);
            return literal[1].replace(/''/g, "'");
        });
        if (!values.length) throw new Error('ENUM has no values');
        return values;
    }

    /**
     * Add an inline (MySQL) enum under `name`, or `name_2`, ... if another enum with
     * different values has that name.
     * @param {string} name - Preferred enum name
     * @param {string[]} values
     * @returns {string} The name used
     */
    addInlineEnum(name, values) {
        let unique = name;
        for (
            let n = 2;
            Object.hasOwn(this.enums, unique) &&
            JSON.stringify(this.enums[unique]) !== JSON.stringify(values);
            n++
        ) {
            unique = `${name}_${n}`;
        }
        this.enums[unique] = values;
        return unique;
    }

    /**
     * Point column types that name a CREATE TYPE enum (quoted or schema-qualified) at the
     * enum's name as declared. Names match as PostgreSQL resolves them: unquoted names are
     * folded to lower case, quoted ones must match exactly.
     */
    applyEnumTypes() {
        const names = Object.keys(this.enums);
        if (!names.length) return;
        const identifier = new RegExp(`^${ID}$`);
        for (const table of Object.values(this.tables)) {
            for (const column of table.columns) {
                if (names.includes(column.type) || !identifier.test(column.type)) continue;
                const key = this.foldedName(column.type);
                const name = Object.keys(this.enumKeys).find(n => this.enumKeys[n] === key);
                if (name) column.type = name;
            }
        }
    }

    // ──────────────────────────────────────────────
    // CREATE INDEX
    // ──────────────────────────────────────────────

    /**
     * Parse a CREATE INDEX statement.
     * @param {string} stmt
     */
    parseCreateIndex(stmt) {
        // The index name is optional in PostgreSQL (CREATE INDEX ON t (a))
        const match = stmt.match(
            new RegExp(
                `CREATE\\s+(UNIQUE\\s+)?(?:(?:NON)?CLUSTERED\\s+)?INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?(?:(?!ON\\b)(${ID})\\s+)?ON\\s+(?:ONLY\\s+)?(${ID})\\s*(?:USING\\s+\\w+\\s*)?\\(`,
                'i'
            )
        );
        if (!match) return;

        const isUnique = !!match[1];
        const indexName = match[2] ? this.tableNameOf(match[2]) : undefined;
        const tableName = this.tableNameOf(match[3]);
        const list = stmt.slice(match.index + match[0].length - 1);
        const columns = this.extractColumnList(list);
        // A partial index (WHERE ...) is stricter than the schema could say
        const close = this.findClosingParen(list, 0);
        const unsupported =
            close !== -1 && /\bWHERE\b/i.test(list.slice(close + 1))
                ? 'partial indexes (WHERE) are not supported'
                : undefined;

        this.pendingIndexes.push({ indexName, tableName, columns, isUnique, unsupported });
    }

    /**
     * Queue a table-level index or composite UNIQUE from CREATE TABLE, named after its
     * CONSTRAINT name or MySQL's `[UNIQUE] KEY|INDEX name (...)`.
     * @param {string} def - Constraint text
     * @param {string} tableName
     * @param {string[]} columns
     * @param {boolean} isUnique
     */
    pushIndex(def, tableName, columns, isUnique) {
        const named =
            def.match(new RegExp(`^CONSTRAINT\\s+(${ID_PART})`, 'i')) ||
            def.match(
                new RegExp(
                    `^(?:UNIQUE\\s+)?(?:KEY|INDEX)\\s+(?!USING\\b|(?:NON)?CLUSTERED\\b)(${ID_PART})\\s*(?:(?:USING\\s+\\w+|(?:NON)?CLUSTERED)\\s*)?\\(`,
                    'i'
                )
            );
        const indexName = named ? this.unquote(named[1]) : undefined;
        this.pendingIndexes.push({ indexName, tableName, columns, isUnique });
    }

    /**
     * Add the queued indexes to their tables' `indexes` lists. A partial index, or one on an
     * expression rather than columns, is skipped.
     * @param {string[]} errors
     */
    applyPendingIndexes(errors) {
        for (const ix of this.pendingIndexes) {
            const label = ix.indexName ? `Index "${ix.indexName}"` : 'Index';
            const table = this.tables[ix.tableName];
            if (!table) {
                errors.push(`${label} references unknown table "${ix.tableName}"`);
                continue;
            }
            if (ix.unsupported) {
                errors.push(`${label} on "${ix.tableName}" skipped: ${ix.unsupported}`);
                continue;
            }
            const cols = ix.columns.map(name =>
                table.columns.find(c => c.name.toLowerCase() === name.toLowerCase())
            );
            const missing = ix.columns.find((_, i) => !cols[i]);
            if (missing !== undefined) {
                errors.push(
                    `${label} on "${ix.tableName}" skipped: no column "${missing}" (expression indexes are not supported)`
                );
                continue;
            }
            const entry = { columns: cols.map(c => c.name) };
            if (ix.isUnique) entry.unique = true;
            if (ix.indexName) entry.name = ix.indexName;
            if (!table.indexes) table.indexes = [];
            table.indexes.push(entry);
        }
    }

    // ──────────────────────────────────────────────
    // Deferred foreign key application
    // ──────────────────────────────────────────────

    /**
     * Apply foreign keys that were declared via ALTER TABLE.
     * @param {string[]} errors
     */
    applyPendingForeignKeys(errors) {
        for (const fk of this.pendingForeignKeys) {
            const table = this.tables[fk.tableName];
            if (!table) {
                errors.push(`ALTER TABLE references unknown table "${fk.tableName}"`);
                continue;
            }
            // Resolve the target case-insensitively and use the spelling as declared
            const refTableName =
                Object.keys(this.tables).find(n => n.toLowerCase() === fk.refTable.toLowerCase()) ||
                fk.refTable;
            const declaredRefTable = this.tables[refTableName];
            let refColumns = fk.refColumns;
            if (!refColumns) {
                const refTable = declaredRefTable;
                refColumns = refTable
                    ? refTable.columns.filter(c => c.primary_key).map(c => c.name)
                    : [];
                if (!refColumns.length) {
                    errors.push(
                        `Foreign key on "${fk.tableName}" references "${fk.refTable}" without columns and no primary key was found`
                    );
                    continue;
                }
            }
            if (refColumns.length !== fk.columns.length) {
                errors.push(
                    `Foreign key on "${fk.tableName}" has ${fk.columns.length} column(s) but references ${refColumns.length} in "${fk.refTable}"`
                );
                continue;
            }
            const findColumn = (tbl, name) =>
                tbl && tbl.columns.find(c => c.name.toLowerCase() === name.toLowerCase());
            if (fk.columns.length > 1) {
                // A composite foreign key goes in the table-level foreign_keys list as one entry
                const cols = fk.columns.map(name => findColumn(table, name));
                const missing = fk.columns.filter((_, i) => !cols[i]);
                missing.forEach(columnName => {
                    errors.push(
                        `ALTER TABLE references unknown column "${columnName}" in table "${fk.tableName}"`
                    );
                });
                if (missing.length) continue;
                const entry = {
                    columns: cols.map(c => c.name),
                    references: {
                        table: refTableName,
                        columns: refColumns.map(
                            name => findColumn(declaredRefTable, name)?.name || name
                        ),
                    },
                    cardinality: 'many-to-one',
                };
                if (fk.onDelete) entry.on_delete = fk.onDelete;
                if (fk.onUpdate) entry.on_update = fk.onUpdate;
                if (!table.foreign_keys) table.foreign_keys = [];
                table.foreign_keys.push(entry);
                continue;
            }
            fk.columns.forEach((columnName, i) => {
                const refCol =
                    declaredRefTable &&
                    declaredRefTable.columns.find(
                        c => c.name.toLowerCase() === refColumns[i].toLowerCase()
                    );
                const col = table.columns.find(
                    c => c.name.toLowerCase() === columnName.toLowerCase()
                );
                if (!col) {
                    errors.push(
                        `ALTER TABLE references unknown column "${columnName}" in table "${fk.tableName}"`
                    );
                    return;
                }
                col.foreign_key = {
                    table: refTableName,
                    column: refCol ? refCol.name : refColumns[i],
                    cardinality: 'many-to-one',
                };
                if (fk.onDelete) col.foreign_key.on_delete = fk.onDelete;
                if (fk.onUpdate) col.foreign_key.on_update = fk.onUpdate;
            });
        }
    }

    /**
     * Apply primary key / unique constraints and indexes that were declared via ALTER TABLE.
     * @param {string[]} errors
     */
    applyPendingKeys(errors) {
        for (const key of this.pendingKeys) {
            const table = this.tables[key.tableName];
            if (!table) {
                errors.push(`ALTER TABLE references unknown table "${key.tableName}"`);
                continue;
            }
            // An index, or a composite UNIQUE (the combination is unique, not each column)
            if (key.kind === 'index' || (key.kind === 'unique' && key.columns.length > 1)) {
                this.pendingIndexes.push({
                    indexName: key.name,
                    tableName: key.tableName,
                    columns: key.columns,
                    isUnique: key.kind === 'unique',
                });
                continue;
            }
            for (const columnName of key.columns) {
                const col = table.columns.find(
                    c => c.name.toLowerCase() === columnName.toLowerCase()
                );
                if (!col) {
                    errors.push(
                        `ALTER TABLE references unknown column "${columnName}" in table "${key.tableName}"`
                    );
                    continue;
                }
                col[key.kind] = true;
            }
        }
    }

    // ──────────────────────────────────────────────
    // Table-level FOREIGN KEY parsing
    // ──────────────────────────────────────────────

    /**
     * Parse a table-level FOREIGN KEY constraint.
     * @param {string} def - Constraint text
     * @param {string} tableName
     */
    parseTableForeignKey(def, tableName) {
        for (const match of def.matchAll(FK_RE)) {
            const onDelete = def.match(
                /\bON\s+DELETE\s+(CASCADE|RESTRICT|NO\s+ACTION|SET\s+NULL|SET\s+DEFAULT)\b/i
            );
            const onUpdate = def.match(
                /\bON\s+UPDATE\s+(CASCADE|RESTRICT|NO\s+ACTION|SET\s+NULL|SET\s+DEFAULT)\b/i
            );

            this.pendingForeignKeys.push({
                tableName,
                columns: this.extractColumnList(`(${match[1]})`),
                refTable: this.tableNameOf(match[2]),
                refColumns: match[3] ? this.extractColumnList(`(${match[3]})`) : undefined,
                onDelete: onDelete ? onDelete[1].toUpperCase() : undefined,
                onUpdate: onUpdate ? onUpdate[1].toUpperCase() : undefined,
            });
        }
    }

    // ──────────────────────────────────────────────
    // Helpers
    // ──────────────────────────────────────────────

    /**
     * Remove quotes ("x", `x`, [x]) from an identifier.
     * @param {string} id
     * @returns {string}
     */
    unquote(id) {
        return id.trim().replace(/^(?:"(.*)"|`(.*)`|\[(.*)\])$/s, (m, a, b, c) => a ?? b ?? c);
    }

    /**
     * Table name from a possibly schema-qualified identifier: the last part, unquoted.
     * e.g. [dbo].[Order Items] → Order Items
     * @param {string} qualified
     * @returns {string}
     */
    tableNameOf(qualified) {
        const parts = qualified.match(new RegExp(ID_PART, 'g'));
        return this.unquote(parts[parts.length - 1]);
    }

    /**
     * Whether the "[" at index i opens a [bracketed] identifier (SQL Server / SQLite).
     * Postgres array syntax (text[], ARRAY['a]b']) does not: a bracketed identifier
     * closes on the same line with no quote inside.
     * @param {string} text
     * @param {number} i
     * @returns {boolean}
     */
    isBracketIdentifier(text, i) {
        if (text[i] !== '[') return false;
        const end = text.indexOf(']', i);
        return end !== -1 && !/['"\n]/.test(text.slice(i + 1, end));
    }

    /**
     * Index of the ")" matching the "(" at openIdx, skipping quoted text; -1 if unbalanced.
     * @param {string} text
     * @param {number} openIdx
     * @returns {number}
     */
    findClosingParen(text, openIdx) {
        let depth = 0;
        let closer = null;

        for (let i = openIdx; i < text.length; i++) {
            const ch = text[i];
            if (closer) {
                if (ch === closer) closer = null;
            } else if (
                ch === "'" ||
                ch === '"' ||
                ch === '`' ||
                this.isBracketIdentifier(text, i)
            ) {
                closer = ch === '[' ? ']' : ch;
            } else if (ch === '(') {
                depth++;
            } else if (ch === ')' && --depth === 0) {
                return i;
            }
        }
        return -1;
    }

    /**
     * Extract the expression after DEFAULT in a column definition, e.g. 'x', 5, now(),
     * (0), 'a'::text. Stops at the next keyword or the end of the definition.
     * @param {string} def
     * @returns {string|null}
     */
    extractDefault(def) {
        // Not SET DEFAULT (an FK action) or GENERATED BY DEFAULT AS IDENTITY
        const start = def.match(/(?<!\b(?:SET|BY)\s+)\bDEFAULT\s+/i);
        if (!start) return null;

        const from = start.index + start[0].length;
        let i = from;
        const skipParens = () => {
            const close = this.findClosingParen(def, i);
            i = close === -1 ? def.length : close + 1;
        };

        // Prefixed string literal: N'..', E'..', B'..', X'..'
        if (/^[NEBX]'/i.test(def.slice(i, i + 2))) i++;

        if (def[i] === "'") {
            i++;
            while (i < def.length && !(def[i] === "'" && def[i + 1] !== "'"))
                i += def[i] === "'" ? 2 : 1;
            i++;
        } else if (def[i] === '(') {
            skipParens();
        } else {
            while (i < def.length && /[\w.$+-]/.test(def[i])) i++;
            if (def[i] === '(') skipParens();
        }

        // Optional casts: ::text, ::character varying(10), ::int[]
        let cast;
        while ((cast = def.slice(i).match(/^::\w+(?:\s+varying)?(?:\s*\([^)]*\))?(?:\[\])?/i))) {
            i += cast[0].length;
        }

        return def.slice(from, i).trim() || null;
    }

    /**
     * Split text on a delimiter, respecting parentheses.
     * @param {string} text
     * @param {string} delimiter
     * @returns {string[]}
     */
    splitTopLevel(text, delimiter) {
        const parts = [];
        let current = '';
        let depth = 0;
        let closer = null;

        for (let i = 0; i < text.length; i++) {
            const ch = text[i];

            if (closer) {
                if (ch === closer) closer = null;
            } else if (
                ch === "'" ||
                ch === '"' ||
                ch === '`' ||
                this.isBracketIdentifier(text, i)
            ) {
                closer = ch === '[' ? ']' : ch;
            } else {
                if (ch === '(') depth++;
                else if (ch === ')') depth--;
                else if (ch === delimiter && depth === 0) {
                    parts.push(current.trim());
                    current = '';
                    continue;
                }
            }

            current += ch;
        }

        if (current.trim()) {
            parts.push(current.trim());
        }

        return parts;
    }

    /**
     * Extract column names from a parenthesised list.
     * e.g. "PRIMARY KEY (id, name)" → ["id", "name"]
     * @param {string} text
     * @returns {string[]}
     */
    extractColumnList(text) {
        const open = text.indexOf('(');
        const close = open === -1 ? -1 : this.findClosingParen(text, open);
        if (close === -1) return [];
        // First identifier of each item, so "id ASC" → id and a MySQL prefix "name(10)" → name;
        // an expression such as lower(email) is kept whole, so it names no column
        return this.splitTopLevel(text.slice(open + 1, close), ',').map(c => {
            const id = c.trim().match(new RegExp(`^(${ID_PART})(\\s*\\(\\s*\\d+\\s*\\))?(\\s|$)`));
            return this.unquote(id ? id[1] : c);
        });
    }

    /**
     * Basic tokeniser — splits on whitespace but keeps parenthesised expressions together.
     * @param {string} text
     * @returns {string[]}
     */
    tokenise(text) {
        const tokens = [];
        let current = '';
        let depth = 0;
        let inQuote = false;
        let quoteChar = '';

        for (let i = 0; i < text.length; i++) {
            const ch = text[i];

            if (
                (ch === "'" || ch === '"' || ch === '`' || this.isBracketIdentifier(text, i)) &&
                !inQuote
            ) {
                inQuote = true;
                quoteChar = ch === '[' ? ']' : ch;
                current += ch;
                continue;
            }
            if (inQuote && ch === quoteChar) {
                inQuote = false;
                current += ch;
                continue;
            }

            if (!inQuote) {
                if (ch === '(') {
                    depth++;
                    current += ch;
                    continue;
                }
                if (ch === ')') {
                    depth--;
                    current += ch;
                    continue;
                }
                if (/\s/.test(ch) && depth === 0) {
                    if (current) tokens.push(current);
                    current = '';
                    continue;
                }
            }

            current += ch;
        }

        if (current) tokens.push(current);
        return tokens;
    }

    /**
     * Try to extract a comment preceding the CREATE TABLE as a description.
     * @param {string} _stmt
     * @param {string} _tableName
     * @returns {string|null}
     */
    extractTableComment(_stmt, _tableName) {
        // Comments are stripped during statement splitting, so we can't reliably
        // recover them. Return null — descriptions can be added manually.
        return null;
    }

    /**
     * Convert parsed schema to YAML text.
     * @param {Object} schema - { tables, dialect, errors }
     * @returns {string} YAML text
     */
    toYAML(schema) {
        if (!schema || !schema.tables || Object.keys(schema.tables).length === 0) {
            return '';
        }

        const lines = [];
        lines.push(`# format: erd-schema`);
        lines.push(`# dialect: ${schema.dialect || 'postgresql'}`);
        lines.push(`# imported: ${new Date().toISOString()}`);
        lines.push('');
        const enumNames = Object.keys(schema.enums || {});
        if (enumNames.length) {
            lines.push('enums:');
            for (const name of enumNames) {
                const values = schema.enums[name].map(v => this.yamlScalar(v));
                lines.push(`  ${this.yamlScalar(name)}: [${values.join(', ')}]`);
            }
            lines.push('');
        }
        lines.push('tables:');

        for (const [tableName, tableData] of Object.entries(schema.tables)) {
            lines.push(`  ${this.yamlScalar(tableName)}:`);
            if (tableData.description) {
                lines.push(`    description: ${this.yamlScalar(tableData.description, true)}`);
            }
            lines.push(`    columns:`);

            for (const col of tableData.columns) {
                lines.push(`      - name: ${this.yamlScalar(col.name)}`);
                lines.push(`        type: ${this.yamlScalar(col.type)}`);

                if (col.primary_key) {
                    lines.push(`        primary_key: true`);
                }
                if (col.auto_increment) {
                    lines.push(`        auto_increment: true`);
                }
                if (col.not_null && !col.primary_key) {
                    lines.push(`        not_null: true`);
                }
                if (col.unique) {
                    lines.push(`        unique: true`);
                }
                if (col.default !== undefined) {
                    lines.push(`        default: ${this.yamlScalar(String(col.default), true)}`);
                }
                if (col.foreign_key) {
                    lines.push(`        foreign_key:`);
                    lines.push(`          table: ${this.yamlScalar(col.foreign_key.table)}`);
                    lines.push(`          column: ${this.yamlScalar(col.foreign_key.column)}`);
                    lines.push(
                        `          cardinality: "${col.foreign_key.cardinality || 'many-to-one'}"`
                    );
                    if (col.foreign_key.on_delete) {
                        lines.push(`          on_delete: ${col.foreign_key.on_delete}`);
                    }
                    if (col.foreign_key.on_update) {
                        lines.push(`          on_update: ${col.foreign_key.on_update}`);
                    }
                }
            }
            const list = names => `[${names.map(n => this.yamlScalar(n)).join(', ')}]`;
            if (tableData.foreign_keys?.length) {
                lines.push(`    foreign_keys:`);
                for (const fk of tableData.foreign_keys) {
                    lines.push(`      - columns: ${list(fk.columns)}`);
                    lines.push(`        references:`);
                    lines.push(`          table: ${this.yamlScalar(fk.references.table)}`);
                    lines.push(`          columns: ${list(fk.references.columns)}`);
                    lines.push(`        cardinality: "${fk.cardinality || 'many-to-one'}"`);
                    if (fk.on_delete) lines.push(`        on_delete: ${fk.on_delete}`);
                    if (fk.on_update) lines.push(`        on_update: ${fk.on_update}`);
                }
            }
            if (tableData.indexes?.length) {
                lines.push(`    indexes:`);
                for (const ix of tableData.indexes) {
                    lines.push(`      - columns: ${list(ix.columns)}`);
                    if (ix.unique) lines.push(`        unique: true`);
                    if (ix.name) lines.push(`        name: ${this.yamlScalar(ix.name)}`);
                }
            }
            lines.push('');
        }

        return lines.join('\n');
    }

    /**
     * Render a string as a YAML scalar. Plain identifiers stay bare; anything else
     * (spaces, colons, '#', keywords such as yes/null, numbers) becomes a JSON
     * double-quoted string, which is valid YAML.
     * @param {string} str
     * @param {boolean} [force] - always quote
     * @returns {string}
     */
    yamlScalar(str, force = false) {
        const s = String(str);
        const plain =
            /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && !/^(y|n|yes|no|true|false|on|off|null)$/i.test(s);
        return plain && !force ? s : JSON.stringify(s);
    }
}

// Singleton instance
export const sqlParser = new SQLParser();
