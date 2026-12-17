-- Reads one of SchweizMobil's files of signposted routes into the database of a mode
-- (data/<mode>.duckdb). The cycling, mountain bike and hiking files are laid out alike:
--
--   Weg     the network, in short stretches that meet end to end; each one once, however
--           many routes use it
--   Route   one row for a route's way out and one for its way back, where the two differ
--   Etappe  the same for each stage of a route
--
-- A route's or a stage's shape is the stretches it runs over, each turned the way it is
-- ridden or walked, in no particular order. Everything is on the Swiss grid (LV95, metres)
-- with heights. Run from the project root, after scripts/<mode>/source.sql:
--   duckdb data/<mode>.duckdb -f scripts/routes/prepare.sql
-- Then derive.sql, export.sql and check.sql.
INSTALL spatial; LOAD spatial;
SET geometry_always_xy = true;
SET VARIABLE source = (SELECT source FROM build);

-- How it is carried, where the way is not ridden.
CREATE OR REPLACE MACRO transport_of(word) AS
  CASE word WHEN 'railway' THEN 'train' WHEN 'boat' THEN 'boat' WHEN 'Bus' THEN 'bus'
            WHEN 'Luftseilbahn' THEN 'cable car' WHEN 'Gondelbahn' THEN 'gondola' WHEN 'Sessellift' THEN 'chairlift'
            WHEN 'Zahnrad- und Standseilbahn' THEN 'mountain railway'
            WHEN '' THEN NULL ELSE 'other transport' END;

-- The stretches. The file gives them no number, so they are numbered by where they lie:
-- the same file gives the same numbers.
CREATE OR REPLACE TABLE way AS
SELECT row_number() OVER (ORDER BY ST_X(ST_StartPoint(geom)), ST_Y(ST_StartPoint(geom)), ST_X(ST_EndPoint(geom)), ST_Y(ST_EndPoint(geom)), ST_AsHEXWKB(geom))::INTEGER AS id,
       coalesce(transport_of(VerkehrM), CASE BelagTLM WHEN 'paved' THEN 'paved' WHEN 'unpaved' THEN 'unpaved' ELSE 'unknown' END) AS surface,
       transport_of(VerkehrM) IS NOT NULL AS carried,
       IsSTrail = 1 AS single_trail,
       NULL::INTEGER AS category,                        -- of trail, where a mode knows it: it says so after this file
       geom
FROM ST_Read(getvariable('source'), layer = 'Weg');

CREATE OR REPLACE MACRO grade_of(word) AS CASE word WHEN 'easy' THEN 1 WHEN 'medium' THEN 2 WHEN 'difficult' THEN 3 END;
-- The classes of route by rank, as an edge carries the highest of the routes on it. The page
-- has the same numbers (web/js/kits/routes/classes.js). 'handicap': the file's word for a
-- barrier-free route, which only the hiking file has. A class that is not known here has
-- no number, and check.sql stops the build.
CREATE OR REPLACE MACRO class_number(word) AS CASE word WHEN 'national' THEN 1 WHEN 'regional' THEN 2 WHEN 'local' THEN 3 WHEN 'handicap' THEN 4 END;
-- 'out': the way out, where the way back is another; 'back': that way back; 'both': one way for both.
CREATE OR REPLACE MACRO variant_of(word) AS CASE word WHEN 'Hinweg' THEN 'out' WHEN 'Rückweg' THEN 'back' ELSE 'both' END;

-- One row per route. The file's ascent is that of the way out; its numbers are rounded.
CREATE OR REPLACE TABLE route AS
SELECT NrR::INTEGER AS id,
       any_value(NameR) AS name,
       any_value(Typ_TR) AS class,                       -- national, regional, local
       any_value(AOrt) AS from_place, any_value(ZOrt) AS to_place,
       any_value(LaengeR)::INTEGER AS km, any_value(HoeheAufR)::INTEGER AS ascent_m, any_value(HoeheAbR)::INTEGER AS descent_m,
       grade_of(any_value(KonditionR)) AS fitness, grade_of(any_value(TechnikR)) AS technique,
       bool_or(Richtung <> 'beide') AS one_way,          -- signposted from start to finish only
       bool_or(Abwicklung = 'Rückweg') AS back_differs
FROM ST_Read(getvariable('source'), layer = 'Route')
GROUP BY NrR;

CREATE OR REPLACE TABLE route_shape AS
SELECT NrR::INTEGER AS route_id, variant_of(Abwicklung) AS variant, geom
FROM ST_Read(getvariable('source'), layer = 'Route');

CREATE OR REPLACE TABLE stage AS
SELECT row_number() OVER (ORDER BY NrR::INTEGER, NrEtappe, variant_of(Abwicklung))::INTEGER AS id,
       NrR::INTEGER AS route_id, NrEtappe::INTEGER AS nr, variant_of(Abwicklung) AS variant,
       NameS AS from_place, NameZ AS to_place,
       DistanzE::INTEGER AS km, HoeheAufE::INTEGER AS ascent_m, HoeheAbE::INTEGER AS descent_m,
       grade_of(KonditionE) AS fitness, grade_of(TechnikE) AS technique,
       -- hours of walking from start to finish and from finish to start: the hiking file only,
       -- and where the way back is another way it has 0 for the second
       nullif(TRY_CAST(ZeitStZiE AS DOUBLE), 0) AS hours_out, nullif(TRY_CAST(ZeitZiStE AS DOUBLE), 0) AS hours_back,
       geom
FROM ST_Read(getvariable('source'), layer = 'Etappe');
