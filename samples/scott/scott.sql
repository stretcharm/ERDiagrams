/*******************************************************************************
   SCOTT Schema — Classic Oracle Demo Database
   Source: Original Oracle sample schema (circa Oracle 5, 1983)
   Description: Fictional company with departments, employees, pay grades,
                and bonus records. The oldest widely-known relational schema.
   Compatibility: Oracle, PostgreSQL, MySQL, SQLite (with minor type adjustments)
   Tables: 4 (DEPT, EMP, SALGRADE, BONUS)
********************************************************************************/

DROP TABLE IF EXISTS BONUS;
DROP TABLE IF EXISTS EMP;
DROP TABLE IF EXISTS SALGRADE;
DROP TABLE IF EXISTS DEPT;

CREATE TABLE DEPT (
    DEPTNO  NUMBER(2)     NOT NULL,
    DNAME   VARCHAR2(14),
    LOC     VARCHAR2(13),
    CONSTRAINT PK_DEPT PRIMARY KEY (DEPTNO)
);

CREATE TABLE EMP (
    EMPNO     NUMBER(4)     NOT NULL,
    ENAME     VARCHAR2(10),
    JOB       VARCHAR2(9),
    MGR       NUMBER(4),
    HIREDATE  DATE,
    SAL       NUMBER(7,2),
    COMM      NUMBER(7,2),
    DEPTNO    NUMBER(2),
    CONSTRAINT PK_EMP PRIMARY KEY (EMPNO),
    CONSTRAINT FK_EMP_DEPT FOREIGN KEY (DEPTNO) REFERENCES DEPT (DEPTNO),
    CONSTRAINT FK_EMP_MGR  FOREIGN KEY (MGR)    REFERENCES EMP  (EMPNO)
);

CREATE TABLE SALGRADE (
    GRADE  NUMBER,
    LOSAL  NUMBER,
    HISAL  NUMBER,
    CONSTRAINT PK_SALGRADE PRIMARY KEY (GRADE)
);

CREATE TABLE BONUS (
    ENAME  VARCHAR2(10),
    JOB    VARCHAR2(9),
    SAL    NUMBER,
    COMM   NUMBER
);

INSERT INTO DEPT VALUES (10, 'ACCOUNTING', 'NEW YORK');
INSERT INTO DEPT VALUES (20, 'RESEARCH',   'DALLAS');
INSERT INTO DEPT VALUES (30, 'SALES',      'CHICAGO');
INSERT INTO DEPT VALUES (40, 'OPERATIONS', 'BOSTON');

INSERT INTO SALGRADE VALUES (1,  700,  1200);
INSERT INTO SALGRADE VALUES (2, 1201,  1400);
INSERT INTO SALGRADE VALUES (3, 1401,  2000);
INSERT INTO SALGRADE VALUES (4, 2001,  3000);
INSERT INTO SALGRADE VALUES (5, 3001,  9999);
