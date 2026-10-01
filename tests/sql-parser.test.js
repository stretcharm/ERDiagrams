// Tests for SQL DDL Parser

// Mock showToast since it depends on the DOM
jest.mock('../js/utils.js', () => ({
    showToast: jest.fn()
}));

import { SQLParser } from '../js/sql-parser.js';

// We need to test the parser logic directly.
// Since SQLParser uses ES modules, we'll test the parsing logic inline.

// Minimal re-implementation for testing (avoids import issues with Jest + ES modules)
class SQLParserTest {
    constructor() {
        this.tables = {};
        this.pendingForeignKeys = [];
        this.pendingIndexes = [];
        this.dialect = null;
    }

    detectDialect(sql) {
        const upper = sql.toUpperCase();
        if (/\bSERIAL\b/.test(upper) || /\bGENERATED\s+(ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY\b/.test(upper)) return 'postgresql';
        if (/\bAUTO_INCREMENT\b/.test(upper) || /\bENGINE\s*=/.test(upper)) return 'mysql';
        if (/\bAUTOINCREMENT\b/.test(upper)) return 'sqlite';
        return 'postgresql';
    }

    unquote(id) {
        return id.replace(/^["`]/, '').replace(/["`]$/, '').trim();
    }

    splitStatements(sql) {
        const statements = [];
        let current = '';
        let depth = 0;
        let inSingleQuote = false;
        let inDoubleQuote = false;
        let inLineComment = false;

        for (let i = 0; i < sql.length; i++) {
            const ch = sql[i];
            const next = sql[i + 1];

            if (!inSingleQuote && !inDoubleQuote && ch === '-' && next === '-') {
                inLineComment = true;
                continue;
            }
            if (inLineComment) {
                if (ch === '\n') { inLineComment = false; current += ' '; }
                continue;
            }
            if (ch === "'" && !inDoubleQuote) inSingleQuote = !inSingleQuote;
            else if (ch === '"' && !inSingleQuote) inDoubleQuote = !inDoubleQuote;

            if (!inSingleQuote && !inDoubleQuote) {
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
        if (current.trim()) statements.push(current.trim());
        return statements;
    }

    splitTopLevel(text, delimiter) {
        const parts = [];
        let current = '';
        let depth = 0;
        let inSingleQuote = false;
        let inDoubleQuote = false;

        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (ch === "'" && !inDoubleQuote) inSingleQuote = !inSingleQuote;
            else if (ch === '"' && !inSingleQuote) inDoubleQuote = !inDoubleQuote;

            if (!inSingleQuote && !inDoubleQuote) {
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
        if (current.trim()) parts.push(current.trim());
        return parts;
    }

    extractColumnList(text) {
        const match = text.match(/\(([^)]+)\)/);
        if (!match) return [];
        return match[1].split(',').map(c => this.unquote(c.trim()));
    }

    tokenise(text) {
        const tokens = [];
        let current = '';
        let depth = 0;
        let inQuote = false;
        let quoteChar = '';

        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if ((ch === "'" || ch === '"') && !inQuote) { inQuote = true; quoteChar = ch; current += ch; continue; }
            if (inQuote && ch === quoteChar) { inQuote = false; current += ch; continue; }
            if (!inQuote) {
                if (ch === '(') { depth++; current += ch; continue; }
                if (ch === ')') { depth--; current += ch; continue; }
                if (/\s/.test(ch) && depth === 0) { if (current) tokens.push(current); current = ''; continue; }
            }
            current += ch;
        }
        if (current) tokens.push(current);
        return tokens;
    }
}

const parser = new SQLParserTest();

describe('SQLParser', () => {
    describe('detectDialect', () => {
        test('detects PostgreSQL from SERIAL keyword', () => {
            expect(parser.detectDialect('CREATE TABLE users (id SERIAL PRIMARY KEY)')).toBe('postgresql');
        });

        test('detects MySQL from AUTO_INCREMENT keyword', () => {
            expect(parser.detectDialect('CREATE TABLE users (id INT AUTO_INCREMENT PRIMARY KEY)')).toBe('mysql');
        });

        test('detects SQLite from AUTOINCREMENT keyword', () => {
            expect(parser.detectDialect('CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT)')).toBe('sqlite');
        });

        test('defaults to postgresql', () => {
            expect(parser.detectDialect('CREATE TABLE users (id INT PRIMARY KEY)')).toBe('postgresql');
        });
    });

    describe('splitStatements', () => {
        test('splits on semicolons', () => {
            const result = parser.splitStatements('CREATE TABLE a (id INT); CREATE TABLE b (id INT);');
            expect(result).toHaveLength(2);
        });

        test('does not split inside parentheses', () => {
            const result = parser.splitStatements('CREATE TABLE a (id INT; name TEXT);');
            // The semicolon inside parens should NOT split
            expect(result).toHaveLength(1);
        });

        test('strips line comments', () => {
            const result = parser.splitStatements('-- This is a comment\nCREATE TABLE a (id INT);');
            expect(result).toHaveLength(1);
            expect(result[0]).toContain('CREATE TABLE');
            expect(result[0]).not.toContain('comment');
        });

        test('handles trailing content without semicolon', () => {
            const result = parser.splitStatements('CREATE TABLE a (id INT)');
            expect(result).toHaveLength(1);
        });
    });

    describe('splitTopLevel', () => {
        test('splits columns on comma', () => {
            const result = parser.splitTopLevel('id INT, name VARCHAR(255), age INT', ',');
            expect(result).toHaveLength(3);
        });

        test('does not split inside parentheses', () => {
            const result = parser.splitTopLevel('id INT, name VARCHAR(255,0), age INT', ',');
            // VARCHAR(255,0) should stay together
            expect(result).toHaveLength(3);
            expect(result[1]).toContain('VARCHAR(255,0)');
        });
    });

    describe('extractColumnList', () => {
        test('extracts from PRIMARY KEY(id, name)', () => {
            const result = parser.extractColumnList('PRIMARY KEY (id, name)');
            expect(result).toEqual(['id', 'name']);
        });

        test('handles quoted identifiers', () => {
            const result = parser.extractColumnList('PRIMARY KEY ("user_id")');
            expect(result).toEqual(['user_id']);
        });

        test('returns empty for no match', () => {
            const result = parser.extractColumnList('no parens here');
            expect(result).toEqual([]);
        });
    });

    describe('tokenise', () => {
        test('splits on whitespace', () => {
            const result = parser.tokenise('id INTEGER NOT NULL');
            expect(result).toEqual(['id', 'INTEGER', 'NOT', 'NULL']);
        });

        test('keeps parenthesised expressions together', () => {
            const result = parser.tokenise('name VARCHAR(255) NOT NULL');
            expect(result[0]).toBe('name');
            expect(result[1]).toBe('VARCHAR(255)');
        });

        test('handles quoted strings', () => {
            const result = parser.tokenise("status VARCHAR(20) DEFAULT 'active'");
            expect(result).toContain("'active'");
        });
    });

    describe('parseCreateTable', () => {
        test('skips MySQL table-level KEY/INDEX lines instead of turning them into columns', () => {
            const sql = `
                CREATE TABLE orders (
                    id INT AUTO_INCREMENT,
                    user_id INT,
                    notes TEXT,
                    PRIMARY KEY (id),
                    KEY idx_user (user_id),
                    INDEX idx_notes (notes),
                    FULLTEXT KEY ft_notes (notes),
                    CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES users(id)
                ) ENGINE=InnoDB;
            `;
            const result = new SQLParser().parse(sql);
            const columnNames = result.tables.orders.columns.map(c => c.name.toLowerCase());
            expect(columnNames).toEqual(['id', 'user_id', 'notes']);
            expect(columnNames).not.toContain('key');
            expect(columnNames).not.toContain('index');
            expect(columnNames).not.toContain('fulltext');
        });
    });

    describe('unquote', () => {
        test('removes double quotes', () => {
            expect(parser.unquote('"users"')).toBe('users');
        });

        test('removes backticks', () => {
            expect(parser.unquote('`users`')).toBe('users');
        });

        test('leaves unquoted strings as-is', () => {
            expect(parser.unquote('users')).toBe('users');
        });
    });
});

describe('real SQLParser: ALTER TABLE PRIMARY KEY / UNIQUE (#56)', () => {
    const parse = sql => new SQLParser().parse(sql);
    const col = (r, t, c) => r.tables[t].columns.find(x => x.name === c);

    test('pg_dump ALTER TABLE ONLY ... ADD CONSTRAINT PRIMARY KEY marks column', () => {
        const r = parse(`
            CREATE TABLE public.users (id integer NOT NULL, email text);
            ALTER TABLE ONLY public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
        `);
        expect(r.errors).toEqual([]);
        expect(col(r, 'users', 'id').primary_key).toBe(true);
        expect(col(r, 'users', 'email').primary_key).toBeUndefined();
    });

    test('composite PRIMARY KEY marks both columns', () => {
        const r = parse(`
            CREATE TABLE t (a int, b int, c int);
            ALTER TABLE t ADD PRIMARY KEY (a, b);
        `);
        expect(col(r, 't', 'a').primary_key).toBe(true);
        expect(col(r, 't', 'b').primary_key).toBe(true);
        expect(col(r, 't', 'c').primary_key).toBeUndefined();
    });

    test('ADD CONSTRAINT UNIQUE marks column unique', () => {
        const r = parse(`
            CREATE TABLE public.users (id integer, email text);
            ALTER TABLE ONLY public.users ADD CONSTRAINT users_email_key UNIQUE (email);
        `);
        expect(col(r, 'users', 'email').unique).toBe(true);
        expect(col(r, 'users', 'id').unique).toBeUndefined();
    });

    test('ALTER before CREATE still applies', () => {
        const r = parse(`
            ALTER TABLE t ADD CONSTRAINT t_pkey PRIMARY KEY (id);
            CREATE TABLE t (id int);
        `);
        expect(col(r, 't', 'id').primary_key).toBe(true);
    });
});

describe('real SQLParser: constraint detection and ON DELETE/UPDATE capture (#57)', () => {
    const parse = sql => new SQLParser().parse(sql);
    const names = (r, t) => r.tables[t].columns.map(c => c.name);

    test('columns named key / checksum / unique_code are kept', () => {
        const r = parse(`
            CREATE TABLE settings (
              id INT, key VARCHAR(100) NOT NULL, value TEXT,
              checksum CHAR(64), checked_at TIMESTAMP, unique_code VARCHAR(20), index_order INT, keyword TEXT
            );
        `);
        expect(names(r, 'settings')).toEqual([
            'id', 'key', 'value', 'checksum', 'checked_at', 'unique_code', 'index_order', 'keyword',
        ]);
    });

    test('real CHECK, UNIQUE and MySQL KEY lines are still not columns', () => {
        const r = parse(`
            CREATE TABLE t (
              a INT, b INT,
              CHECK (a > 0),
              UNIQUE (a),
              CONSTRAINT chk CHECK (b > 0),
              KEY idx_b (b)
            );
        `);
        expect(names(r, 't')).toEqual(['a', 'b']);
        expect(r.tables.t.columns[0].unique).toBe(true);
    });

    test('unnamed UNIQUE KEY/INDEX lines are not columns; columns named unique* are kept', () => {
        const r = parse(`
            CREATE TABLE u (
              email VARCHAR(50), unique VARCHAR(10), unique_code VARCHAR(50),
              UNIQUE KEY (email),
              UNIQUE INDEX (unique_code)
            );
        `);
        expect(names(r, 'u')).toEqual(['email', 'unique', 'unique_code']);
        expect(r.tables.u.columns[0].unique).toBe(true);
    });

    test('ON DELETE SET NULL ON UPDATE CASCADE captures only the actions', () => {
        const r = parse(`
            CREATE TABLE p (id INT PRIMARY KEY);
            CREATE TABLE c (id INT, pid INT REFERENCES p(id) ON DELETE SET NULL ON UPDATE CASCADE NOT NULL);
        `);
        const fk = r.tables.c.columns.find(x => x.name === 'pid').foreign_key;
        expect(fk.on_delete).toBe('SET NULL');
        expect(fk.on_update).toBe('CASCADE');
    });

    test('ALTER TABLE FOREIGN KEY captures only the actions', () => {
        const r = parse(`
            CREATE TABLE p (id INT PRIMARY KEY);
            CREATE TABLE c (id INT, pid INT);
            ALTER TABLE c ADD CONSTRAINT fk FOREIGN KEY (pid) REFERENCES p (id) ON DELETE CASCADE ON UPDATE NO ACTION;
        `);
        const fk = r.tables.c.columns.find(x => x.name === 'pid').foreign_key;
        expect(fk.on_delete).toBe('CASCADE');
        expect(fk.on_update).toBe('NO ACTION');
    });
});

describe('SQLParser - quoted, schema-qualified and bracketed identifiers (#58)', () => {
    const parse = sql => new SQLParser().parse(sql);
    const col = (r, t, c) => r.tables[t].columns.find(x => x.name === c);

    test('quoted table and column names with spaces', () => {
        const r = parse(`
            CREATE TABLE "Order Items" ("Item Id" INT PRIMARY KEY, "weird: name" TEXT);
            CREATE TABLE \`Order Notes\` (\`Note Id\` INT, item INT REFERENCES "Order Items" ("Item Id"));
        `);
        expect(Object.keys(r.tables)).toEqual(['Order Items', 'Order Notes']);
        expect(r.tables['Order Items'].columns.map(c => c.name)).toEqual(['Item Id', 'weird: name']);
        expect(col(r, 'Order Items', 'Item Id').primary_key).toBe(true);
        expect(col(r, 'Order Notes', 'item').foreign_key.table).toBe('Order Items');
        expect(col(r, 'Order Notes', 'item').foreign_key.column).toBe('Item Id');
    });

    test('schema-qualified names use the last part', () => {
        const r = parse(`
            CREATE TABLE public.users (id INT PRIMARY KEY);
            CREATE TABLE public."Order Items" (id INT, uid INT REFERENCES public.users(id));
            CREATE TABLE "public"."posts" (id INT, uid INT);
            ALTER TABLE "public"."posts" ADD FOREIGN KEY (uid) REFERENCES \`shop\`.\`users\` (id);
        `);
        expect(Object.keys(r.tables)).toEqual(['users', 'Order Items', 'posts']);
        expect(col(r, 'Order Items', 'uid').foreign_key.table).toBe('users');
        expect(col(r, 'posts', 'uid').foreign_key.table).toBe('users');
        expect(r.errors).toEqual([]);
    });

    test('SSMS-style script with GO separators and bracketed identifiers', () => {
        const r = parse(`
SET ANSI_NULLS ON
GO
SET QUOTED_IDENTIFIER ON
GO
CREATE TABLE [dbo].[Customers](
    [Id] [int] IDENTITY(1,1) NOT NULL,
    [Name] [nvarchar](100) NOT NULL,
 CONSTRAINT [PK_Customers] PRIMARY KEY CLUSTERED
(
    [Id] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF) ON [PRIMARY]
) ON [PRIMARY]
GO
CREATE TABLE [dbo].[Orders](
    [Id] [int] IDENTITY(1,1) NOT NULL,
    [CustomerId] [int] NOT NULL,
    [Order Date] [datetime] NULL,
 CONSTRAINT [PK_Orders] PRIMARY KEY CLUSTERED ([Id] ASC) WITH (PAD_INDEX = OFF) ON [PRIMARY]
) ON [PRIMARY]
GO
ALTER TABLE [dbo].[Orders]  WITH CHECK ADD  CONSTRAINT [FK_Orders_Customers] FOREIGN KEY([CustomerId])
REFERENCES [dbo].[Customers] ([Id])
GO
ALTER TABLE [dbo].[Orders] CHECK CONSTRAINT [FK_Orders_Customers]
GO
`);
        expect(r.errors).toEqual([]);
        expect(Object.keys(r.tables)).toEqual(['Customers', 'Orders']);
        expect(r.tables.Orders.columns.map(c => c.name)).toEqual(['Id', 'CustomerId', 'Order Date']);
        expect(col(r, 'Orders', 'Id').primary_key).toBe(true);
        expect(col(r, 'Orders', 'Id').auto_increment).toBe(true);
        expect(col(r, 'Orders', 'Id').type).toBe('int');
        expect(col(r, 'Orders', 'Order Date').primary_key).toBeUndefined();
        expect(col(r, 'Customers', 'Id').primary_key).toBe(true);
        expect(col(r, 'Orders', 'CustomerId').foreign_key).toEqual({
            table: 'Customers',
            column: 'Id',
            cardinality: 'many-to-one'
        });
    });
});
