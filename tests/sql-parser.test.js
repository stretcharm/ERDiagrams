// Tests for SQL DDL Parser

// Mock showToast since it depends on the DOM
jest.mock('../js/utils.js', () => ({
    showToast: jest.fn(),
}));

import { SQLParser } from '../js/sql-parser.js';

const parser = new SQLParser();

describe('SQLParser', () => {
    describe('detectDialect', () => {
        test('detects PostgreSQL from SERIAL keyword', () => {
            expect(parser.detectDialect('CREATE TABLE users (id SERIAL PRIMARY KEY)')).toBe(
                'postgresql'
            );
        });

        test('detects MySQL from AUTO_INCREMENT keyword', () => {
            expect(
                parser.detectDialect('CREATE TABLE users (id INT AUTO_INCREMENT PRIMARY KEY)')
            ).toBe('mysql');
        });

        test('detects SQLite from AUTOINCREMENT keyword', () => {
            expect(
                parser.detectDialect('CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT)')
            ).toBe('sqlite');
        });

        test('defaults to postgresql', () => {
            expect(parser.detectDialect('CREATE TABLE users (id INT PRIMARY KEY)')).toBe(
                'postgresql'
            );
        });
    });

    describe('splitStatements', () => {
        test('splits on semicolons', () => {
            const result = parser.splitStatements(
                'CREATE TABLE a (id INT); CREATE TABLE b (id INT);'
            );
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
            'id',
            'key',
            'value',
            'checksum',
            'checked_at',
            'unique_code',
            'index_order',
            'keyword',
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
        expect(r.tables['Order Items'].columns.map(c => c.name)).toEqual([
            'Item Id',
            'weird: name',
        ]);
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
        expect(r.tables.Orders.columns.map(c => c.name)).toEqual([
            'Id',
            'CustomerId',
            'Order Date',
        ]);
        expect(col(r, 'Orders', 'Id').primary_key).toBe(true);
        expect(col(r, 'Orders', 'Id').auto_increment).toBe(true);
        expect(col(r, 'Orders', 'Id').type).toBe('int');
        expect(col(r, 'Orders', 'Order Date').primary_key).toBeUndefined();
        expect(col(r, 'Customers', 'Id').primary_key).toBe(true);
        expect(col(r, 'Orders', 'CustomerId').foreign_key).toEqual({
            table: 'Customers',
            column: 'Id',
            cardinality: 'many-to-one',
        });
    });
});

describe('SQLParser - trailing DEFAULTs, type lengths and composite/multi-clause FKs (#59)', () => {
    const parse = sql => new SQLParser().parse(sql);
    const col = (r, t, c) => r.tables[t].columns.find(x => x.name === c);

    test('DEFAULT at the end of a column definition is kept', () => {
        const r = parse(`
            CREATE TABLE t (
                a int DEFAULT 5,
                b text DEFAULT 'x',
                c timestamp DEFAULT now(),
                d int DEFAULT (0),
                e varchar(10) DEFAULT 'a, b',
                f text DEFAULT 'x'::text,
                g int DEFAULT -1,
                \`status\` enum('active','off') NOT NULL DEFAULT 'active'
            );
        `);
        expect(col(r, 't', 'a').default).toBe('5');
        expect(col(r, 't', 'b').default).toBe('x');
        expect(col(r, 't', 'c').default).toBe('now()');
        expect(col(r, 't', 'd').default).toBe('(0)');
        expect(col(r, 't', 'e').default).toBe('a, b');
        expect(col(r, 't', 'f').default).toBe("'x'::text");
        expect(col(r, 't', 'g').default).toBe('-1');
        expect(col(r, 't', 'status').default).toBe('active');
        expect(col(r, 't', 'status').not_null).toBe(true);
    });

    test('DEFAULT followed by another keyword and ON DELETE SET DEFAULT', () => {
        const r = parse(`
            CREATE TABLE p (id int PRIMARY KEY);
            CREATE TABLE t (
                a int DEFAULT 5 NOT NULL,
                b text DEFAULT 'x' UNIQUE,
                p_id int REFERENCES p (id) ON DELETE SET DEFAULT
            );
        `);
        expect(col(r, 't', 'a').default).toBe('5');
        expect(col(r, 't', 'a').not_null).toBe(true);
        expect(col(r, 't', 'b').default).toBe('x');
        expect(col(r, 't', 'b').unique).toBe(true);
        expect(col(r, 't', 'p_id').default).toBeUndefined();
        expect(col(r, 't', 'p_id').foreign_key.on_delete).toBe('SET DEFAULT');
    });

    test('doubled quotes in a string default are unescaped (#172)', () => {
        const r = parse("CREATE TABLE t (a text DEFAULT 'it''s', b text DEFAULT '');");
        expect(col(r, 't', 'a').default).toBe("it's");
        expect(col(r, 't', 'b').default).toBe('');
    });

    test('string defaults that look like expressions keep their quotes', () => {
        const r = parse(
            "CREATE TABLE t (a text DEFAULT 'NULL', b text DEFAULT 'now()', c text DEFAULT 'CURRENT_DATE', d text DEFAULT 'Pending (new)', e text DEFAULT 'abc');"
        );
        expect(col(r, 't', 'a').default).toBe("'NULL'");
        expect(col(r, 't', 'b').default).toBe("'now()'");
        expect(col(r, 't', 'c').default).toBe("'CURRENT_DATE'");
        expect(col(r, 't', 'd').default).toBe("'Pending (new)'");
        expect(col(r, 't', 'e').default).toBe('abc');
    });

    test('toYAML emits default', () => {
        const parser = new SQLParser();
        const yaml = parser.toYAML(parser.parse(`CREATE TABLE t (a int DEFAULT 5);`));
        expect(yaml).toContain('default: "5"');
    });

    test('character varying and numeric keep their lengths', () => {
        const r = parse(`
            CREATE TABLE t (
                a character varying(255) NOT NULL,
                b character varying (50),
                c numeric(10, 2),
                d decimal(8,3) DEFAULT 0,
                f double precision,
                g character varying
            );
        `);
        expect(col(r, 't', 'a').type).toBe('VARCHAR(255)');
        expect(col(r, 't', 'b').type).toBe('VARCHAR(50)');
        expect(col(r, 't', 'c').type).toBe('numeric(10, 2)');
        expect(col(r, 't', 'd').type).toBe('decimal(8,3)');
        expect(col(r, 't', 'f').type).toBe('DOUBLE PRECISION');
        expect(col(r, 't', 'g').type).toBe('VARCHAR');
    });

    test('text after the table body does not leak into the last column', () => {
        const r = parse(`CREATE TABLE child (id int, extra text) INHERITS (parent);`);
        expect(r.errors).toEqual([]);
        expect(col(r, 'child', 'extra').type).toBe('text');
    });

    test('composite table-level FOREIGN KEY becomes one table-level foreign_keys entry (#173)', () => {
        const r = parse(`
            CREATE TABLE orgs (id int, region_id int, PRIMARY KEY (id, region_id));
            CREATE TABLE t (
                org_id int, region_id int,
                CONSTRAINT fk FOREIGN KEY (org_id, region_id) REFERENCES orgs (id, region_id) ON DELETE CASCADE
            );
        `);
        expect(r.errors).toEqual([]);
        expect(r.tables.t.foreign_keys).toEqual([
            {
                columns: ['org_id', 'region_id'],
                references: { table: 'orgs', columns: ['id', 'region_id'] },
                cardinality: 'many-to-one',
                on_delete: 'CASCADE',
            },
        ]);
        expect(col(r, 't', 'org_id').foreign_key).toBeUndefined();
        expect(col(r, 't', 'region_id').foreign_key).toBeUndefined();
    });

    test('composite FK via ALTER TABLE, resolved case-insensitively and to the PK when no columns are listed (#173)', () => {
        const r = parse(`
            CREATE TABLE Orgs (Id int, Region_Id int, PRIMARY KEY (Id, Region_Id));
            CREATE TABLE t (org_id int, region_id int);
            ALTER TABLE t ADD CONSTRAINT fk1 FOREIGN KEY (ORG_ID, REGION_ID) REFERENCES orgs (id, region_id);
            ALTER TABLE t ADD FOREIGN KEY (org_id, region_id) REFERENCES orgs ON UPDATE CASCADE;
        `);
        expect(r.errors).toEqual([]);
        expect(r.tables.t.foreign_keys).toEqual([
            {
                columns: ['org_id', 'region_id'],
                references: { table: 'Orgs', columns: ['Id', 'Region_Id'] },
                cardinality: 'many-to-one',
            },
            {
                columns: ['org_id', 'region_id'],
                references: { table: 'Orgs', columns: ['Id', 'Region_Id'] },
                cardinality: 'many-to-one',
                on_update: 'CASCADE',
            },
        ]);
    });

    test('composite FK naming an unknown column is reported and skipped (#173)', () => {
        const r = parse(`
            CREATE TABLE o (id int, r int, PRIMARY KEY (id, r));
            CREATE TABLE t (a int, b int, FOREIGN KEY (a, nope) REFERENCES o (id, r));
        `);
        expect(r.errors).toEqual(['ALTER TABLE references unknown column "nope" in table "t"']);
        expect(r.tables.t.foreign_keys).toBeUndefined();
    });

    test('toYAML writes the composite FK as a table-level list that loads back (#173)', () => {
        const jsyaml = require('js-yaml');
        const p = new SQLParser();
        const yaml = p.toYAML(
            p.parse(`
                CREATE TABLE "order lines" (order_id int, line_no int, PRIMARY KEY (order_id, line_no));
                CREATE TABLE shipments (
                    id int PRIMARY KEY, order_id int, line_no int,
                    FOREIGN KEY (order_id, line_no) REFERENCES "order lines" (order_id, line_no) ON DELETE SET NULL
                );
            `)
        );
        const data = jsyaml.load(yaml);
        expect(data.tables['order lines'].columns.filter(c => c.primary_key)).toHaveLength(2);
        expect(data.tables.shipments.foreign_keys).toEqual([
            {
                columns: ['order_id', 'line_no'],
                references: { table: 'order lines', columns: ['order_id', 'line_no'] },
                cardinality: 'many-to-one',
                on_delete: 'SET NULL',
            },
        ]);
    });

    test('composite FK with mismatched column counts is reported, not dropped silently', () => {
        const r = parse(`
            CREATE TABLE o (id int, r int);
            CREATE TABLE t (a int, b int, FOREIGN KEY (a, b) REFERENCES o (id));
        `);
        expect(r.errors).toHaveLength(1);
        expect(r.errors[0]).toMatch(/2 column\(s\) but references 1/);
        expect(col(r, 't', 'a').foreign_key).toBeUndefined();
    });

    test('REFERENCES without a column list defaults to the target primary key', () => {
        const r = parse(`
            CREATE TABLE settings (id int PRIMARY KEY);
            CREATE TABLE t (
                id int,
                parent_id INT REFERENCES settings ON DELETE SET NULL,
                FOREIGN KEY (id) REFERENCES settings
            );
        `);
        expect(r.errors).toEqual([]);
        expect(col(r, 't', 'parent_id').foreign_key).toEqual({
            table: 'settings',
            column: 'id',
            cardinality: 'many-to-one',
            on_delete: 'SET NULL',
        });
        expect(col(r, 't', 'id').foreign_key.column).toBe('id');
    });

    test('REFERENCES without a column list and no target primary key is reported', () => {
        const r = parse(`
            CREATE TABLE s (id int);
            CREATE TABLE t (s_id int REFERENCES s);
        `);
        expect(r.errors).toHaveLength(1);
        expect(r.errors[0]).toMatch(/no primary key/);
    });

    test('multi-clause ALTER TABLE keeps every foreign key with its own actions', () => {
        const r = parse(`
            CREATE TABLE a (id int PRIMARY KEY);
            CREATE TABLE b (id int PRIMARY KEY);
            CREATE TABLE t (a_id int, b_id int);
            ALTER TABLE t
                ADD CONSTRAINT fk1 FOREIGN KEY (a_id) REFERENCES a (id) ON DELETE CASCADE,
                ADD CONSTRAINT fk2 FOREIGN KEY (b_id) REFERENCES b (id) ON DELETE SET NULL;
        `);
        expect(r.errors).toEqual([]);
        expect(col(r, 't', 'a_id').foreign_key).toEqual({
            table: 'a',
            column: 'id',
            cardinality: 'many-to-one',
            on_delete: 'CASCADE',
        });
        expect(col(r, 't', 'b_id').foreign_key).toEqual({
            table: 'b',
            column: 'id',
            cardinality: 'many-to-one',
            on_delete: 'SET NULL',
        });
    });

    test('composite UNIQUE does not mark each column unique', () => {
        const r = parse(`
            CREATE TABLE t (a int, b int, c int, UNIQUE (a, b), UNIQUE (c));
            ALTER TABLE t ADD CONSTRAINT u UNIQUE (a, c);
        `);
        expect(col(r, 't', 'a').unique).toBeUndefined();
        expect(col(r, 't', 'b').unique).toBeUndefined();
        expect(col(r, 't', 'c').unique).toBe(true);
    });

    test('CREATE TEMPORARY / UNLOGGED TABLE are parsed', () => {
        const r = parse(`
            CREATE TEMPORARY TABLE a (id int);
            CREATE UNLOGGED TABLE IF NOT EXISTS b (id int);
            CREATE GLOBAL TEMP TABLE c (id int);
        `);
        expect(Object.keys(r.tables)).toEqual(['a', 'b', 'c']);
    });
});

describe('SQLParser - YAML quoting and FK case resolution (#60)', () => {
    const jsyaml = require('js-yaml');
    const roundTrip = sql => {
        const p = new SQLParser();
        return jsyaml.load(p.toYAML(p.parse(sql)));
    };

    test('awkward table and column names round-trip exactly', () => {
        const y = roundTrip(`
            CREATE TABLE "order items" ("yes" int, "null" int, "123" int, "a:b" int, "#tag" int, "col # 1" int);
            CREATE TABLE "no" (id int);
        `);
        expect(Object.keys(y.tables)).toEqual(['order items', 'no']);
        expect(y.tables['order items'].columns.map(c => c.name)).toEqual([
            'yes',
            'null',
            '123',
            'a:b',
            '#tag',
            'col # 1',
        ]);
    });

    test('defaults and FK targets are quoted', () => {
        const y = roundTrip(`
            CREATE TABLE "my tbl" ("my id" int PRIMARY KEY);
            CREATE TABLE t (r int DEFAULT 5, s text DEFAULT 'a: b # c', f int REFERENCES "my tbl"("my id"));
        `);
        const cols = y.tables.t.columns;
        expect(cols[0].default).toBe('5');
        expect(cols[1].default).toBe('a: b # c');
        expect(cols[2].foreign_key).toMatchObject({ table: 'my tbl', column: 'my id' });
    });

    test('FK references resolve case-insensitively to the declared spelling', () => {
        const p = new SQLParser();
        const r = p.parse(`
            CREATE TABLE users (id int PRIMARY KEY);
            CREATE TABLE posts (uid int REFERENCES Users(ID));
        `);
        expect(r.errors).toEqual([]);
        expect(r.tables.posts.columns[0].foreign_key).toMatchObject({
            table: 'users',
            column: 'id',
        });
    });
});

describe('SQLParser - indexes (#174)', () => {
    const parse = sql => new SQLParser().parse(sql);

    test('reads CREATE INDEX and CREATE UNIQUE INDEX into the table indexes list', () => {
        const r = parse(`
            CREATE TABLE person (id INT PRIMARY KEY, First_Name TEXT, last_name TEXT, email TEXT);
            CREATE INDEX ix_person_name ON person (last_name, first_name);
            CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ux_email" ON ONLY public.person USING btree (email);
        `);
        expect(r.errors).toEqual([]);
        expect(r.tables.person.indexes).toEqual([
            { columns: ['last_name', 'First_Name'], name: 'ix_person_name' },
            { columns: ['email'], unique: true, name: 'ux_email' },
        ]);
    });

    test('reads MySQL KEY / INDEX lines and composite UNIQUE constraints', () => {
        const r = parse(`
            CREATE TABLE orders (
                id INT AUTO_INCREMENT,
                user_id INT,
                code VARCHAR(10),
                notes TEXT,
                PRIMARY KEY (id),
                KEY idx_user (user_id),
                INDEX (code),
                FULLTEXT KEY ft_notes (notes),
                UNIQUE (code),
                UNIQUE KEY uq_user_code (user_id, code),
                CONSTRAINT uq_code_notes UNIQUE (code, notes)
            ) ENGINE=InnoDB;
        `);
        expect(r.errors).toEqual([]);
        const { columns, indexes } = r.tables.orders;
        expect(columns.find(c => c.name === 'code').unique).toBe(true);
        expect(indexes).toEqual([
            { columns: ['user_id'], name: 'idx_user' },
            { columns: ['code'] },
            { columns: ['user_id', 'code'], unique: true, name: 'uq_user_code' },
            { columns: ['code', 'notes'], unique: true, name: 'uq_code_notes' },
        ]);
    });

    test('a composite UNIQUE added by ALTER TABLE becomes a unique index', () => {
        const r = parse(`
            CREATE TABLE t (a INT, b INT);
            ALTER TABLE t ADD CONSTRAINT uq_ab UNIQUE (a, b);
            ALTER TABLE t ADD UNIQUE (b, a);
        `);
        expect(r.errors).toEqual([]);
        expect(r.tables.t.indexes).toEqual([
            { columns: ['a', 'b'], unique: true, name: 'uq_ab' },
            { columns: ['b', 'a'], unique: true },
        ]);
        expect(r.tables.t.columns.some(c => c.unique)).toBe(false);
    });

    test('skips expression indexes and indexes on unknown tables with an error', () => {
        const r = parse(`
            CREATE TABLE t (email TEXT);
            CREATE INDEX ix_lower ON t (lower(email));
            CREATE INDEX ix_missing ON nope (a);
        `);
        expect(r.tables.t.indexes).toBeUndefined();
        expect(r.errors).toEqual([
            'Index "ix_lower" on "t" skipped: no column "lower(email)" (expression indexes are not supported)',
            'Index "ix_missing" references unknown table "nope"',
        ]);
    });

    test('toYAML writes the indexes list and it loads back', () => {
        const jsyaml = require('js-yaml');
        const p = new SQLParser();
        const yaml = p.toYAML(
            p.parse(`
                CREATE TABLE t (a INT PRIMARY KEY, "b c" INT);
                CREATE UNIQUE INDEX "ix 1" ON t (a, "b c");
                CREATE INDEX ix2 ON t ("b c");
            `)
        );
        expect(yaml).toContain('    indexes:\n      - columns: [a, "b c"]\n        unique: true');
        expect(jsyaml.load(yaml).tables.t.indexes).toEqual([
            { columns: ['a', 'b c'], unique: true, name: 'ix 1' },
            { columns: ['b c'], name: 'ix2' },
        ]);
    });
});

describe('SQLParser - index review fixes (#174)', () => {
    const parse = sql => new SQLParser().parse(sql);
    const T = 'CREATE TABLE t (id INT, name VARCHAR(50), other INT);';

    test('keeps every column of a list with MySQL prefix lengths', () => {
        const r = parse(`
            CREATE TABLE t (id INT, name VARCHAR(50), other INT, KEY idx_n (name(10), other));
            CREATE INDEX ix ON t (name (10) DESC, other);
        `);
        expect(r.errors).toEqual([]);
        expect(r.tables.t.indexes).toEqual([
            { columns: ['name', 'other'], name: 'idx_n' },
            { columns: ['name', 'other'], name: 'ix' },
        ]);
    });

    test('skips a partial index with an error', () => {
        const r = parse(`${T} CREATE UNIQUE INDEX ux ON t (name) WHERE other IS NULL;`);
        expect(r.tables.t.indexes).toBeUndefined();
        expect(r.errors).toEqual([
            'Index "ux" on "t" skipped: partial indexes (WHERE) are not supported',
        ]);
    });

    test('imports an unnamed PostgreSQL CREATE INDEX ON t (...)', () => {
        const r = parse(
            `${T} CREATE INDEX ON t (name); CREATE UNIQUE INDEX ON t USING btree (other);`
        );
        expect(r.errors).toEqual([]);
        expect(r.tables.t.indexes).toEqual([
            { columns: ['name'] },
            { columns: ['other'], unique: true },
        ]);
    });

    test('reads MySQL ALTER TABLE ADD UNIQUE KEY / ADD INDEX', () => {
        const r = parse(`${T}
            ALTER TABLE t ADD UNIQUE KEY uq_n (name, other), ADD INDEX ix_o (other, name);
            ALTER TABLE t ADD KEY (other);
            ALTER TABLE t ADD UNIQUE INDEX uq_one (name);
        `);
        expect(r.errors).toEqual([]);
        expect(r.tables.t.indexes).toEqual([
            { columns: ['name', 'other'], unique: true, name: 'uq_n' },
            { columns: ['other', 'name'], name: 'ix_o' },
            { columns: ['other'] },
        ]);
        // A single-column UNIQUE still marks the column
        expect(r.tables.t.columns.find(c => c.name === 'name').unique).toBe(true);
    });

    test('UNIQUE KEY name USING BTREE (...) is a unique index, not a column', () => {
        const r = parse('CREATE TABLE t (id INT, a INT, b INT, UNIQUE KEY uk USING BTREE (a, b));');
        expect(r.tables.t.columns.map(c => c.name)).toEqual(['id', 'a', 'b']);
        expect(r.tables.t.indexes).toEqual([{ columns: ['a', 'b'], unique: true, name: 'uk' }]);
    });

    test('INDEX name NONCLUSTERED (...) keeps its name; an unnamed CLUSTERED one has none', () => {
        const named = parse('CREATE TABLE t (id INT, a INT, INDEX ix_a NONCLUSTERED (a));');
        expect(named.tables.t.indexes).toEqual([{ columns: ['a'], name: 'ix_a' }]);
        const unnamed = parse('CREATE TABLE t (id INT, a INT, INDEX CLUSTERED (a));');
        expect(unnamed.tables.t.indexes).toEqual([{ columns: ['a'] }]);
    });
});

describe('SQLParser - enum types (#175)', () => {
    test('reads PostgreSQL CREATE TYPE ... AS ENUM and the columns that use it', () => {
        const result = parser.parse(`
            CREATE TYPE public."Order Status" AS ENUM ('pending', 'it''s paid');
            CREATE TABLE orders (
                id SERIAL PRIMARY KEY,
                status "Order Status" NOT NULL DEFAULT 'pending',
                mood public.MOOD,
                moods mood[]
            );
            CREATE TYPE mood AS ENUM ('sad', 'ok');
            CREATE TYPE pair AS (a INT, b INT);
        `);
        expect(result.errors).toEqual([]);
        expect(result.enums).toEqual({
            'Order Status': ['pending', "it's paid"],
            mood: ['sad', 'ok'],
        });
        const types = result.tables.orders.columns.map(c => c.type);
        // Quoted, schema-qualified and case-folded references use the enum's name; arrays stay
        expect(types).toEqual(['INTEGER', 'Order Status', 'mood', 'mood[]']);
        expect(result.tables.orders.columns[1].default).toBe('pending');
    });

    test('reads a MySQL inline ENUM into an enum named after the table and column', () => {
        const result = parser.parse(`
            CREATE TABLE shirts (
                id INT AUTO_INCREMENT PRIMARY KEY,
                size ENUM('s', 'm', 'NOT NULL') NOT NULL DEFAULT 's',
                fit ENUM ('slim', 'regular')
            ) ENGINE=InnoDB;
        `);
        expect(result.errors).toEqual([]);
        expect(result.enums).toEqual({
            shirts_size: ['s', 'm', 'NOT NULL'],
            shirts_fit: ['slim', 'regular'],
        });
        expect(result.tables.shirts.columns[1]).toMatchObject({
            type: 'shirts_size',
            not_null: true,
            default: 's',
        });
        expect(result.tables.shirts.columns[2].type).toBe('shirts_fit');
    });

    test('toYAML writes the enums block, which validates', () => {
        const jsyaml = require('js-yaml');
        const { validateYAML } = jest.requireActual('../js/utils.js');
        const result = parser.parse(`
            CREATE TYPE status AS ENUM ('yes', '1', 'a b');
            CREATE TABLE t (id INT PRIMARY KEY, s status);
        `);
        const data = jsyaml.load(parser.toYAML(result));
        expect(data.enums).toEqual({ status: ['yes', '1', 'a b'] });
        const validation = validateYAML(data);
        expect(validation.errors).toEqual([]);
        expect(validation.warnings).toEqual([]);
    });
});

describe('SQLParser - enum name quoting (#175)', () => {
    test('a quoted type name matches only an enum of exactly that name', () => {
        const result = parser.parse(`
            CREATE TYPE "Mood" AS ENUM ('sad', 'ok');
            CREATE TABLE t (id INT PRIMARY KEY, a "mood", b "Mood", c mood);
        `);
        // Unquoted mood is folded to mood, which is not the quoted "Mood" either
        expect(result.tables.t.columns.map(c => c.type)).toEqual(['INT', '"mood"', 'Mood', 'mood']);
    });

    test('an unquoted declaration matches unquoted names in any case and its quoted lower-case name', () => {
        const result = parser.parse(`
            CREATE TYPE Mood AS ENUM ('sad', 'ok');
            CREATE TABLE t (id INT PRIMARY KEY, a MOOD, b "mood", c "Mood");
        `);
        expect(result.tables.t.columns.map(c => c.type)).toEqual(['INT', 'Mood', 'Mood', '"Mood"']);
    });
});
