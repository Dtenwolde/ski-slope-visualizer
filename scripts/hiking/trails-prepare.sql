-- Reads swisstopo's signposted hiking trails (swissTLM3D Wanderwege) into the hiking
-- mode's database, and tells SchweizMobil's stretches which category of trail each lies on.
--
-- The two files are of the same paths, cut into stretches differently: no stretch of the
-- one is a stretch of the other. All but a twentieth of SchweizMobil's network (96 %) lies
-- within a metre and a half of a trail of swisstopo's, so the two are matched by where they lie.
-- Run from the project root, after scripts/routes/prepare.sql and before derive.sql:
--   duckdb data/hiking.duckdb -f scripts/hiking/trails-prepare.sql
LOAD spatial;
SET geometry_always_xy = true;
SET VARIABLE trails = (SELECT trails FROM build);

-- How near a point has to lie to a line to be on it, in metres.
CREATE OR REPLACE MACRO on_it() AS 1.5;

-- The stretches, on the Swiss grid (LV95, metres) with heights. `category`: 1 a hiking
-- trail (signposted yellow), 2 a mountain trail (white-red-white), 3 an alpine trail
-- (white-blue-white). The page has the same numbers (web/js/modes/hiking/index.js).
-- A ferry is a stretch like any other, with the boat for a surface.
CREATE OR REPLACE TABLE trail_way AS
SELECT row_number() OVER (ORDER BY ST_X(ST_StartPoint(geom)), ST_Y(ST_StartPoint(geom)), ST_X(ST_EndPoint(geom)), ST_Y(ST_EndPoint(geom)), ST_AsHEXWKB(geom))::INTEGER AS id,
       CASE wanderwege WHEN 'Wanderweg' THEN 1 WHEN 'Bergwanderweg' THEN 2 WHEN 'Alpinwanderweg' THEN 3 END AS category,
       CASE WHEN objektart = 'Faehre' THEN 'boat'
            ELSE CASE belagsart WHEN 'Hart' THEN 'paved' WHEN 'Natur' THEN 'unpaved' ELSE 'unknown' END END AS surface,
       geom, ST_Force2D(geom) AS flat
FROM ST_Read(getvariable('trails'), layer = 'tlm_strassen_strasse');

-- A stretch of SchweizMobil's is on a trail if two of the three points a quarter, a half
-- and three quarters along it are; where those lie on trails of different categories, it
-- takes the more demanding one. A boat or a cable car is on none.
CREATE OR REPLACE TABLE way_category AS
WITH probe AS (
  SELECT w.id AS way_id, k, ST_Force2D(ST_LineInterpolatePoint(w.geom, k / 4.0)) AS point
  FROM way w, (SELECT unnest([1, 2, 3]) AS k)
  WHERE NOT w.carried),
hit AS (
  SELECT p.way_id, p.k, arg_min(t.category, ST_Distance(t.flat, p.point)) AS category
  FROM probe p JOIN trail_way t ON ST_DWithin(t.flat, p.point, on_it())
  GROUP BY p.way_id, p.k)
SELECT way_id, max(category) AS category FROM hit GROUP BY way_id HAVING count(*) >= 2;

UPDATE way SET category = NULL;
UPDATE way SET category = c.category FROM way_category c WHERE c.way_id = way.id;
