# Sample Database Schemas

Reference of well-known sample databases for testing and demonstration.  
The schemas in `samples/` are ready to use. The rest are listed for future addition.

---

## Available in `samples/`

### `samples/scott/` — SCOTT (4 tables)
- **Domain:** Classic Oracle fictional company (departments, employees, pay grades)
- **Origin:** Oracle Corporation, ~1983 — the original demo schema shipped with Oracle 5
- **Tables:** `DEPT`, `EMP`, `SALGRADE`, `BONUS`
- **Notable:** Self-referencing FK on `EMP.MGR → EMP.EMPNO` (manager hierarchy); `BONUS` is intentionally denormalised (no FK)
- **SQL source:** Canonical — bundled with every Oracle installation

### `samples/chinook/` — Chinook (11 tables)
- **Domain:** Digital media store (music artists, albums, tracks, invoices, playlists)
- **Origin:** Luis Rocha, [github.com/lerocha/chinook-database](https://github.com/lerocha/chinook-database)
- **Tables:** `Artist`, `Album`, `Genre`, `MediaType`, `Track`, `Employee`, `Customer`, `Invoice`, `InvoiceLine`, `Playlist`, `PlaylistTrack`
- **Notable:** Composite PK on `PlaylistTrack`; self-referencing FK on `Employee.ReportsTo`; available for SQLite, MySQL, PostgreSQL, SQL Server, Oracle, DB2
- **SQL source:** `Chinook_Sqlite.sql` (DDL-only version saved locally)

### `samples/northwind/` — Northwind (14 tables) — Microsoft
- **Domain:** Import/export specialty food company (orders, products, suppliers, customers)
- **Origin:** Microsoft Access sample, later ported widely
- **Tables:** `categories`, `suppliers`, `products`, `shippers`, `customers`, `customer_demographics`, `customer_customer_demo`, `employees`, `orders`, `order_details`, `region`, `territories`, `employee_territories`, `us_states`
- **Source:** [github.com/pthom/northwind_psql](https://github.com/pthom/northwind_psql) (PostgreSQL)
- **Groups:** Orders · Product Catalog · People · Geography · Customer Demographics

---

## Future Additions

### Sakila / Pagila (15 tables + views) — MySQL / PostgreSQL
- **Domain:** DVD rental store (films, rentals, inventory, staff, payments)
- **Origin:** MySQL AB (Sakila, 2006); PostgreSQL port is Pagila
- **Tables:** `Actor`, `Film`, `FilmActor`, `FilmCategory`, `Category`, `Language`, `Inventory`, `Store`, `Staff`, `Customer`, `Rental`, `Payment`, `Address`, `City`, `Country`
- **Get it:** [dev.mysql.com/doc/sakila](https://dev.mysql.com/doc/sakila/en/) · [github.com/devrimgunduz/pagila](https://github.com/devrimgunduz/pagila) (PostgreSQL)
- **Why add it:** Largest of the classic samples; great for testing scrolling/layout with many tables and junction tables

### Oracle HR Schema (7 tables)
- **Domain:** Human resources — employees, departments, jobs, locations
- **Origin:** Oracle Corporation, bundled as teaching schema
- **Tables:** `Employees`, `Departments`, `Jobs`, `JobHistory`, `Locations`, `Countries`, `Regions`
- **Get it:** [github.com/oracle/db-sample-schemas](https://github.com/oracle/db-sample-schemas)
- **Why add it:** Compact but realistic HR model; hierarchical department/location structure

### Employee Sample Database (6 tables) — MySQL/Bytebase
- **Domain:** Large employee dataset (~300k employees)
- **Origin:** Originally by Fusheng Wang and Carlo Zaniolo; maintained by Bytebase
- **Tables:** `employees`, `departments`, `dept_emp`, `dept_manager`, `titles`, `salaries`
- **Get it:** [github.com/bytebase/employee-sample-database](https://github.com/bytebase/employee-sample-database)
- **Why add it:** Deliberately simple schema, good for stress-testing with large data volumes

### Adventure Works (many tables) — Microsoft
- **Domain:** Bicycle manufacturer (manufacturing, sales, HR, purchasing)
- **Origin:** Microsoft SQL Server sample (replaced Northwind for SQL Server 2005+)
- **Tables:** 70+ across schemas (`HumanResources`, `Person`, `Production`, `Purchasing`, `Sales`)
- **Get it:** [github.com/Microsoft/sql-server-samples/tree/master/samples/databases/adventure-works](https://github.com/Microsoft/sql-server-samples/tree/master/samples/databases/adventure-works)
- **Why add it:** Best large-schema test; multi-schema organisation; good stress test for group layout

### World Database — MySQL
- **Domain:** Countries, cities, and languages
- **Origin:** Statistics Finland, adapted by MySQL
- **Tables:** `country`, `city`, `countrylanguage` (3 tables)
- **Get it:** [dev.mysql.com/doc/world-setup](https://dev.mysql.com/doc/world-setup/en/)
- **Why add it:** Tiny schema — good as a minimal smoke-test fixture

### DrawSQL Open-Source Templates
- **URL:** [drawsql.app/templates/tags/open-source](https://drawsql.app/templates/tags/open-source)
- **Why useful:** Browsable ERD templates across many domains (e-commerce, SaaS, social, logistics) — useful for picking domain-specific examples

---

## Quick Comparison

| Schema               | Tables | Domain              | DB Systems                        | Difficulty | In samples/ |
|----------------------|--------|---------------------|-----------------------------------|------------|-------------|
| SCOTT                | 4      | Employee/Dept       | Oracle (all via port)             | Minimal    | ✓           |
| World                | 3      | Geography           | MySQL (all via port)              | Minimal    |             |
| Chinook              | 11     | Music / Media       | SQLite, MySQL, PG, MSSQL, Oracle  | Small      | ✓           |
| Oracle HR            | 7      | Human Resources     | Oracle                            | Small      |             |
| Employee Sample      | 6      | HR                  | MySQL, PostgreSQL, SQLite         | Small      |             |
| Northwind            | 14     | Food Trade          | MSSQL, PG, SQLite (ports)         | Medium     | ✓           |
| Sakila/Pagila        | 15     | DVD Rental          | MySQL / PostgreSQL                | Medium     |             |
| Adventure Works      | 70+    | Manufacturing/Sales | SQL Server (PG port available)    | Large      |             |
