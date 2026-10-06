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

### `samples/Festive50/` — Festive Fifty (7 tables)

- **Domain:** Music chart history: artists, tracks and their yearly chart appearances, plus metadata-enrichment workflow tables
- **Origin:** Imported from PostgreSQL DDL with the app's SQL import
- **Tables:** `artists`, `tracks`, `appearances`, `artist_links`, `audit_log`, `match_candidates`, `lastfm_candidates`
- **Notable:** Wide tables (`artists` has 30 columns and a per-table `view: max_visible_columns: 20` override); two FKs from one table to the same target (`appearances.track_id` / `override_track_id → tracks`, `artist_links.artist_id` / `related_artist_id → artists`); three tables without any FK; `not_null` and `default` values kept from the import
- **Groups:** Music Catalog · Relationships (three tables left ungrouped)

### `samples/adventureworks/` — AdventureWorks (68 tables) — Microsoft

- **Domain:** Bicycle manufacturer (manufacturing, sales, HR, purchasing)
- **Origin:** Microsoft SQL Server sample (replaced Northwind for SQL Server 2005+)
- **Source:** [github.com/lorint/AdventureWorks-for-Postgres](https://github.com/lorint/AdventureWorks-for-Postgres) (PostgreSQL port, MIT)
- **Notable:** 91 FKs, all added by `ALTER TABLE`; many composite primary keys; PascalCase identifiers
- **Groups:** one per source schema: Person · Human Resources · Production · Purchasing · Sales
- **SQL file:** DDL only. Data loading, views and functions are removed, the nested `CREATE SCHEMA … CREATE TABLE` blocks are flattened, and the script's `ALTER TABLE ADD/DROP COLUMN` steps are folded into each `CREATE TABLE`

### `samples/omop/` — OMOP Common Data Model v5.4 (39 tables)

- **Domain:** Observational healthcare data (patients, visits, conditions, drugs, standard vocabularies)
- **Origin:** OHDSI, [github.com/OHDSI/CommonDataModel](https://github.com/OHDSI/CommonDataModel) (Apache-2.0)
- **Notable:** 178 FKs from a separate constraints file; heavily referenced `concept` table (most FKs point at it); 12 tables with no primary key, as published
- **Groups:** Clinical Data · Health System · Health Economics · Derived Elements · Metadata · Vocabulary · Results (the CDM's own table categories)
- **SQL file:** the PostgreSQL `ddl`, `primary_keys` and `constraints` files concatenated, with the `@cdmDatabaseSchema.` placeholder removed

### `samples/musicbrainz/` — MusicBrainz (370 tables)

- **Domain:** Open music encyclopedia (artists, releases, recordings, works, labels, edits, relationships)
- **Origin:** MetaBrainz Foundation, [github.com/metabrainz/musicbrainz-server](https://github.com/metabrainz/musicbrainz-server) (GPL-2.0-or-later)
- **Notable:** Largest sample: 762 FKs and 105 `l_*` relationship tables; loads with `simple` / `key-ref-only` settings to keep tables small
- **Groups:** one per entity prefix (`artist_*`, `release_*`, `l_*`, …), 27 groups
- **SQL file:** `CreateTables.sql`, `CreatePrimaryKeys.sql` and `CreateFKConstraints.sql` concatenated, with psql `\set` lines and `BEGIN;`/`COMMIT;` removed. The YAML leaves out the four `PARTITION OF` tables (`artist_release_va` and similar), which have no columns of their own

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

| Schema          | Tables | Domain              | DB Systems                       | Difficulty | In samples/ |
| --------------- | ------ | ------------------- | -------------------------------- | ---------- | ----------- |
| SCOTT           | 4      | Employee/Dept       | Oracle (all via port)            | Minimal    | ✓           |
| World           | 3      | Geography           | MySQL (all via port)             | Minimal    |             |
| Chinook         | 11     | Music / Media       | SQLite, MySQL, PG, MSSQL, Oracle | Small      | ✓           |
| Oracle HR       | 7      | Human Resources     | Oracle                           | Small      |             |
| Employee Sample | 6      | HR                  | MySQL, PostgreSQL, SQLite        | Small      |             |
| Northwind       | 14     | Food Trade          | MSSQL, PG, SQLite (ports)        | Medium     | ✓           |
| Festive Fifty   | 7      | Music charts        | PostgreSQL                       | Small      | ✓           |
| Sakila/Pagila   | 15     | DVD Rental          | MySQL / PostgreSQL               | Medium     |             |
| AdventureWorks  | 68     | Manufacturing/Sales | SQL Server (PG port available)   | Large      | ✓           |
| OMOP CDM 5.4    | 39     | Healthcare          | PG, MSSQL, Oracle, Redshift, ... | Medium     | ✓           |
| MusicBrainz     | 370    | Music encyclopedia  | PostgreSQL                       | Very large | ✓           |
