-- Swiss ski runs in DUX (or any DuckDB client), on data/swiss-ski.duckdb.
--
-- Open the database in DUX, then open this file: it becomes a query tab.
-- A GEOMETRY cell is drawn as a small sketch. Click it for a map under the row, or
-- select several rows, right-click and choose Show on Map (up to 5,000 cells).
--
-- What to expect of the map: it fits the view to the shape, and its outlines are Natural
-- Earth at 1:10 million (borders, canton lines, large lakes and rivers, some town names).
-- Around one ski run, a frame a kilometre wide, there is nothing of that to draw: the run
-- stands on plain ground. Zoom out, or start from a shape as large as a canton (query 1).
--
-- DUX's charts are drawn in Ask, from a result: the last four queries are made for that.

LOAD spatial;

-- 1. The whole country: every downhill run of a canton as one shape. Select all the rows
--    and choose Show on Map: Switzerland's outline, canton lines, lakes and rivers show.
SELECT canton,
       count(*)                          AS runs,
       round(sum(length_m) / 1000)       AS km,
       ST_Collect(list(geometry))        AS shape
FROM runs
WHERE downhill AND geometry_type = 'LINESTRING' AND country = 'CH'   -- not the far side of the areas that cross the border
GROUP BY canton
ORDER BY km DESC;

-- 2. One ski area, one shape for each difficulty: four rows. About 20 km across, so the
--    Italian border is the only outline in the frame.
SELECT colour,
       count(*)                          AS runs,
       round(sum(length_m) / 1000, 1)    AS km,
       ST_Collect(list(geometry))        AS shape
FROM runs
WHERE downhill AND geometry_type = 'LINESTRING' AND ski_area ILIKE '%Zermatt%'
GROUP BY colour
ORDER BY km DESC;

-- 3. The steepest black runs, each with its own line. One run alone is on plain ground;
--    select all twenty rows for a map that spans the Alps.
SELECT name, ski_area, canton, length_m, vertical_m, steepest_100m_pct, geometry
FROM runs
WHERE downhill AND colour = 'black' AND length_m >= 500
ORDER BY steepest_100m_pct DESC
LIMIT 20;

-- 4. Lifts and runs of one area side by side.
SELECT 'lifts' AS what, count(*) AS n, ST_Collect(list(geometry)) AS shape
FROM lifts WHERE ski_area ILIKE '%Laax%'
UNION ALL
SELECT 'runs', count(*), ST_Collect(list(geometry))
FROM runs WHERE downhill AND geometry_type = 'LINESTRING' AND ski_area ILIKE '%Laax%';

-- 5. A spatial question: downhill runs within 5 km of the Jungfraujoch.
--    ST_Distance_Spheroid measures in metres and wants the axis order said.
SET geometry_always_xy = true;
SELECT name, colour, ski_area, length_m,
       round(ST_Distance_Spheroid(ST_Centroid(ST_Force2D(geometry)), ST_Point(7.9853, 46.5475))) AS metres_away,
       geometry
FROM runs
WHERE downhill AND geometry_type = 'LINESTRING'
  AND ST_Distance_Spheroid(ST_Centroid(ST_Force2D(geometry)), ST_Point(7.9853, 46.5475)) < 5000
ORDER BY metres_away;

-- 6. Chart: bars. Does a run's colour match its gradient?
--    (Swiss guideline: blue up to 25 %, red up to 40 %, black steeper.)
SELECT colour,
       count(*)                                 AS runs,
       round(median(avg_slope_pct), 1)          AS median_average_pct,
       round(median(steepest_100m_pct), 1)      AS median_steepest_100m_pct
FROM runs
WHERE downhill AND length_m >= 300
GROUP BY colour
ORDER BY median_steepest_100m_pct;

-- 7. Chart: a line. The elevation profile of the longest black run of Zermatt.
SELECT p.distance_m, p.elevation_m
FROM run_profile p
WHERE p.run_id = (SELECT id FROM runs
                  WHERE downhill AND colour = 'black' AND ski_area ILIKE '%Zermatt%'
                  ORDER BY length_m DESC LIMIT 1)
ORDER BY p.seq;

-- 8. Chart: a heat map. Kilometres of piste by canton and colour.
SELECT canton, colour, round(sum(length_m) / 1000) AS km
FROM runs
WHERE downhill AND colour <> 'unknown' AND country = 'CH'
GROUP BY canton, colour
HAVING sum(length_m) > 5000
ORDER BY canton, colour;

-- 9. Chart: points. Length against vertical drop of the long runs, colour as the group.
SELECT length_m, vertical_m, colour, name, ski_area
FROM runs
WHERE downhill AND length_m >= 3000 AND colour IN ('blue', 'red', 'black')
ORDER BY length_m DESC;
