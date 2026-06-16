/*******************************************************************************
   Northwind Database
   Source: https://github.com/pthom/northwind_psql (PostgreSQL port)
   Original: Microsoft Access / SQL Server sample database
   Description: Fictitious specialty food import/export company.
   DB Server: PostgreSQL (also available for SQLite, MySQL, SQL Server)
   Tables: 14
********************************************************************************/

DROP TABLE IF EXISTS customer_customer_demo;
DROP TABLE IF EXISTS employee_territories;
DROP TABLE IF EXISTS order_details;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS territories;
DROP TABLE IF EXISTS employee_territories;
DROP TABLE IF EXISTS customer_demographics;
DROP TABLE IF EXISTS customers;
DROP TABLE IF EXISTS employees;
DROP TABLE IF EXISTS categories;
DROP TABLE IF EXISTS suppliers;
DROP TABLE IF EXISTS shippers;
DROP TABLE IF EXISTS region;
DROP TABLE IF EXISTS us_states;

CREATE TABLE categories (
    category_id    SMALLINT              NOT NULL,
    category_name  CHARACTER VARYING(15) NOT NULL,
    description    TEXT,
    picture        BYTEA,
    CONSTRAINT pk_categories PRIMARY KEY (category_id)
);

CREATE TABLE suppliers (
    supplier_id    SMALLINT              NOT NULL,
    company_name   CHARACTER VARYING(40) NOT NULL,
    contact_name   CHARACTER VARYING(30),
    contact_title  CHARACTER VARYING(30),
    address        CHARACTER VARYING(60),
    city           CHARACTER VARYING(15),
    region         CHARACTER VARYING(15),
    postal_code    CHARACTER VARYING(10),
    country        CHARACTER VARYING(15),
    phone          CHARACTER VARYING(24),
    fax            CHARACTER VARYING(24),
    homepage       TEXT,
    CONSTRAINT pk_suppliers PRIMARY KEY (supplier_id)
);

CREATE TABLE products (
    product_id         SMALLINT              NOT NULL,
    product_name       CHARACTER VARYING(40) NOT NULL,
    supplier_id        SMALLINT,
    category_id        SMALLINT,
    quantity_per_unit  CHARACTER VARYING(20),
    unit_price         REAL,
    units_in_stock     SMALLINT,
    units_on_order     SMALLINT,
    reorder_level      SMALLINT,
    discontinued       INTEGER               NOT NULL,
    CONSTRAINT pk_products PRIMARY KEY (product_id),
    CONSTRAINT fk_products_categories FOREIGN KEY (category_id) REFERENCES categories (category_id),
    CONSTRAINT fk_products_suppliers  FOREIGN KEY (supplier_id) REFERENCES suppliers  (supplier_id)
);

CREATE TABLE shippers (
    shipper_id    SMALLINT              NOT NULL,
    company_name  CHARACTER VARYING(40) NOT NULL,
    phone         CHARACTER VARYING(24),
    CONSTRAINT pk_shippers PRIMARY KEY (shipper_id)
);

CREATE TABLE customers (
    customer_id    CHARACTER VARYING(5)  NOT NULL,
    company_name   CHARACTER VARYING(40) NOT NULL,
    contact_name   CHARACTER VARYING(30),
    contact_title  CHARACTER VARYING(30),
    address        CHARACTER VARYING(60),
    city           CHARACTER VARYING(15),
    region         CHARACTER VARYING(15),
    postal_code    CHARACTER VARYING(10),
    country        CHARACTER VARYING(15),
    phone          CHARACTER VARYING(24),
    fax            CHARACTER VARYING(24),
    CONSTRAINT pk_customers PRIMARY KEY (customer_id)
);

CREATE TABLE customer_demographics (
    customer_type_id  CHARACTER VARYING(5) NOT NULL,
    customer_desc     TEXT,
    CONSTRAINT pk_customer_demographics PRIMARY KEY (customer_type_id)
);

CREATE TABLE customer_customer_demo (
    customer_id       CHARACTER VARYING(5) NOT NULL,
    customer_type_id  CHARACTER VARYING(5) NOT NULL,
    CONSTRAINT pk_customer_customer_demo PRIMARY KEY (customer_id, customer_type_id),
    CONSTRAINT fk_ccd_customers           FOREIGN KEY (customer_id)      REFERENCES customers           (customer_id),
    CONSTRAINT fk_ccd_customer_demographics FOREIGN KEY (customer_type_id) REFERENCES customer_demographics (customer_type_id)
);

CREATE TABLE employees (
    employee_id        SMALLINT              NOT NULL,
    last_name          CHARACTER VARYING(20) NOT NULL,
    first_name         CHARACTER VARYING(10) NOT NULL,
    title              CHARACTER VARYING(30),
    title_of_courtesy  CHARACTER VARYING(25),
    birth_date         DATE,
    hire_date          DATE,
    address            CHARACTER VARYING(60),
    city               CHARACTER VARYING(15),
    region             CHARACTER VARYING(15),
    postal_code        CHARACTER VARYING(10),
    country            CHARACTER VARYING(15),
    home_phone         CHARACTER VARYING(24),
    extension          CHARACTER VARYING(4),
    photo              BYTEA,
    notes              TEXT,
    reports_to         SMALLINT,
    photo_path         CHARACTER VARYING(255),
    CONSTRAINT pk_employees PRIMARY KEY (employee_id),
    CONSTRAINT fk_employees_employees FOREIGN KEY (reports_to) REFERENCES employees (employee_id)
);

CREATE TABLE orders (
    order_id         SMALLINT              NOT NULL,
    customer_id      CHARACTER VARYING(5),
    employee_id      SMALLINT,
    order_date       DATE,
    required_date    DATE,
    shipped_date     DATE,
    ship_via         SMALLINT,
    freight          REAL,
    ship_name        CHARACTER VARYING(40),
    ship_address     CHARACTER VARYING(60),
    ship_city        CHARACTER VARYING(15),
    ship_region      CHARACTER VARYING(15),
    ship_postal_code CHARACTER VARYING(10),
    ship_country     CHARACTER VARYING(15),
    CONSTRAINT pk_orders            PRIMARY KEY (order_id),
    CONSTRAINT fk_orders_customers  FOREIGN KEY (customer_id) REFERENCES customers (customer_id),
    CONSTRAINT fk_orders_employees  FOREIGN KEY (employee_id) REFERENCES employees (employee_id),
    CONSTRAINT fk_orders_shippers   FOREIGN KEY (ship_via)    REFERENCES shippers  (shipper_id)
);

CREATE TABLE order_details (
    order_id    SMALLINT NOT NULL,
    product_id  SMALLINT NOT NULL,
    unit_price  REAL     NOT NULL,
    quantity    SMALLINT NOT NULL,
    discount    REAL     NOT NULL,
    CONSTRAINT pk_order_details         PRIMARY KEY (order_id, product_id),
    CONSTRAINT fk_order_details_orders  FOREIGN KEY (order_id)   REFERENCES orders   (order_id),
    CONSTRAINT fk_order_details_products FOREIGN KEY (product_id) REFERENCES products (product_id)
);

CREATE TABLE region (
    region_id           SMALLINT              NOT NULL,
    region_description  CHARACTER VARYING(60) NOT NULL,
    CONSTRAINT pk_region PRIMARY KEY (region_id)
);

CREATE TABLE territories (
    territory_id           CHARACTER VARYING(20) NOT NULL,
    territory_description  CHARACTER VARYING(60) NOT NULL,
    region_id              SMALLINT              NOT NULL,
    CONSTRAINT pk_territories            PRIMARY KEY (territory_id),
    CONSTRAINT fk_territories_region     FOREIGN KEY (region_id) REFERENCES region (region_id)
);

CREATE TABLE employee_territories (
    employee_id   SMALLINT              NOT NULL,
    territory_id  CHARACTER VARYING(20) NOT NULL,
    CONSTRAINT pk_employee_territories             PRIMARY KEY (employee_id, territory_id),
    CONSTRAINT fk_employee_territories_employees   FOREIGN KEY (employee_id)  REFERENCES employees   (employee_id),
    CONSTRAINT fk_employee_territories_territories FOREIGN KEY (territory_id) REFERENCES territories (territory_id)
);

CREATE TABLE us_states (
    state_id      SMALLINT               NOT NULL,
    state_name    CHARACTER VARYING(100),
    state_abbr    CHARACTER VARYING(2),
    state_region  CHARACTER VARYING(50),
    CONSTRAINT pk_us_states PRIMARY KEY (state_id)
);
