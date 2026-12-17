-- Builds data/ski.duckdb from the OpenSkiMap GeoJSON dumps (see scripts/ski/fetch.sh).
-- Run from the project root:  duckdb data/ski.duckdb -f scripts/ski/prepare.sql
-- Then scripts/ski/derive.sql (gradient stretches, routing graph, snow stations) and
-- scripts/ski/export.sql (what the web page reads).
--
-- *_world tables: the dumps as they are (every country).
-- runs, lifts, ski_areas, run_profile: Switzerland, flat columns. A ski area that reaches
-- across the border comes whole, with its runs and lifts on the other side.

INSTALL spatial; LOAD spatial;
SET geometry_always_xy = true;   -- lon/lat order; DuckDB 2.0 wants this said explicitly

-- The dumps hold one feature per line, between a header line and "," lines.
-- Reading them line by line (and skipping what is not a feature) avoids
-- parsing one 866 MB JSON object.
CREATE OR REPLACE MACRO openskimap(path) AS TABLE
  SELECT *
  FROM read_json(path, format = 'newline_delimited', ignore_errors = true,
                 sample_size = 20000, maximum_object_size = 67108864)
  WHERE id IS NOT NULL;

CREATE OR REPLACE TABLE runs_world      AS FROM openskimap('data/raw/openskimap-runs/runs.geojson');
CREATE OR REPLACE TABLE lifts_world     AS FROM openskimap('data/raw/openskimap-lifts/lifts.geojson');
CREATE OR REPLACE TABLE ski_areas_world AS FROM openskimap('data/raw/openskimap-areas/ski_areas.geojson');

-- A feature lists every country and region it touches. This is its Swiss one.
CREATE OR REPLACE MACRO ch_place(places) AS
  list_filter(places, lambda p: p.iso3166_1Alpha2 = 'CH')[1];
-- The place to call it by: its Swiss one, or else the first it lists.
CREATE OR REPLACE MACRO home_place(places) AS coalesce(ch_place(places), places[1]);
-- A canton's two letters; outside Switzerland, the country's.
CREATE OR REPLACE MACRO canton_of(place) AS
  CASE WHEN place.iso3166_1Alpha2 = 'CH' THEN replace(place.iso3166_2, 'CH-', '') ELSE place.iso3166_1Alpha2 END;

-- The ski areas that lie in Switzerland, at least in part.
SET VARIABLE swiss_areas = (SELECT list(id) FROM ski_areas_world WHERE ch_place(places) IS NOT NULL);
-- Of those, the ones with a kilometre or more of runs on Swiss ground are shown whole: a
-- skier in Zermatt or Champéry skis the Italian or the French side on the same pass. An area
-- that only touches the border (Balme - Vallorcine has one Swiss lift) stays out.
SET VARIABLE whole_areas = (
  SELECT coalesce(list(id), [])
  FROM (SELECT sa.properties.id AS id
        FROM runs_world w, unnest(w.skiAreas) AS t(sa)
        WHERE ch_place(w.places) IS NOT NULL AND ST_GeometryType(w.geometry) = 'LINESTRING'
          AND list_contains(getvariable('swiss_areas'), sa.properties.id)
        GROUP BY 1
        HAVING sum(ST_Length_Spheroid(w.geometry)) >= 1000));
-- Whether a run or a lift belongs on the page: it is in Switzerland, or in one of those areas.
CREATE OR REPLACE MACRO shown(places, areas) AS
  ch_place(places) IS NOT NULL
  OR list_has_any(list_transform(areas, lambda a: a.properties.id), getvariable('whole_areas'));
-- The ski area to file it under: the first of its areas that reaches into Switzerland.
CREATE OR REPLACE MACRO home_area(areas) AS
  coalesce(list_filter(areas, lambda a: list_contains(getvariable('swiss_areas'), a.properties.id))[1], areas[1]);

-- Longitude and latitude to the Swiss grid (LV95): metres, so distances and bearings are plain.
CREATE OR REPLACE MACRO lv95(g) AS ST_Transform(ST_Force2D(g), 'EPSG:4326', 'EPSG:2056');

CREATE OR REPLACE TABLE runs AS
WITH ch AS (
  SELECT *,
         home_place(places)        AS place,
         home_area(skiAreas)       AS area,
         ST_Z(ST_StartPoint(geometry)) >= ST_Z(ST_EndPoint(geometry)) AS top_first,   -- the line as mapped runs downhill
         -- Coordinates to five decimals, about a metre: a third fewer bytes for the page to
         -- fetch, and nothing a skier would see. Everything derived later starts from this line.
         ST_ReducePrecision(ST_Force2D(geometry), 0.00001) AS rounded,
         elevationProfile.heights  AS h,     -- one height every `res` metres along the run
         elevationProfile.resolution AS res,
         -- Compass bearing from the run's top to its bottom (NULL for an area)
         (degrees(CASE WHEN ST_Z(ST_StartPoint(geometry)) >= ST_Z(ST_EndPoint(geometry))
                       THEN ST_Azimuth(lv95(ST_StartPoint(geometry)), lv95(ST_EndPoint(geometry)))
                       ELSE ST_Azimuth(lv95(ST_EndPoint(geometry)), lv95(ST_StartPoint(geometry)))
                  END) + 360) % 360 AS bearing
  FROM runs_world
  WHERE shown(places, skiAreas)
)
SELECT
  id,
  name,
  ref,
  uses,
  list_contains(uses, 'downhill') AS downhill,
  difficulty,
  -- Colour on a Swiss piste map. Yellow is a marked, ungroomed itinerary.
  CASE difficulty
    WHEN 'novice'       THEN 'green'
    WHEN 'easy'         THEN 'blue'
    WHEN 'intermediate' THEN 'red'
    WHEN 'advanced'     THEN 'black'
    WHEN 'expert'       THEN 'black'
    WHEN 'freeride'     THEN 'yellow'
    WHEN 'extreme'      THEN 'yellow'
    ELSE 'unknown'
  END AS colour,
  grooming,
  lit,
  snowmaking,
  gladed,
  patrolled,
  oneway,
  area.properties.name AS ski_area,
  area.properties.id   AS ski_area_id,
  list_transform(skiAreas, lambda a: a.properties.id) AS ski_area_ids,
  place.iso3166_1Alpha2       AS country,
  canton_of(place)            AS canton,     -- outside Switzerland: the country
  place.localized.en.region   AS region,
  place.localized.en.locality AS locality,
  len(list_distinct(list_transform(places, lambda p: p.iso3166_1Alpha2))) > 1 AS crosses_border,
  ST_GeometryType(geometry)::VARCHAR AS geometry_type,
  CASE WHEN ST_GeometryType(geometry) = 'LINESTRING'
       THEN round(ST_Length_Spheroid(geometry), 1) END AS length_m,
  round(list_max(h), 1)               AS top_m,
  round(list_min(h), 1)               AS bottom_m,
  round(list_max(h) - list_min(h), 1) AS vertical_m,
  -- Gradients are measured along the mapped line, so a run that traverses a
  -- slope reads flatter than the slope itself.
  round(100 * (list_max(h) - list_min(h)) / nullif((len(h) - 1) * res, 0), 1) AS avg_slope_pct,
  round(100 * list_max(list_transform(range(1, len(h)),
                                      lambda i: abs(h[i] - h[i + 1]) / res)), 1) AS max_slope_pct,
  -- Steepest stretch of four profile steps (about 100 m): less noisy than one step.
  round(100 * list_max(list_transform(range(1, len(h) - 3),
                                      lambda i: abs(h[i] - h[i + 4]) / (4 * res))), 1) AS steepest_100m_pct,
  -- The way the run heads downhill, which is roughly the way its slope faces. A run that
  -- traverses a slope heads across it, so this is the run's direction, not the terrain's.
  round(bearing) AS aspect_deg,
  ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][floor(((bearing + 22.5) % 360) / 45)::INTEGER + 1] AS faces,
  ['north', 'east', 'south', 'west'][floor(((bearing + 45) % 360) / 90)::INTEGER + 1] AS facing,
  top_first,
  -- should rounding ever change what kind of shape it is, the shape stays as it was
  CASE WHEN ST_GeometryType(rounded) = ST_GeometryType(geometry) AND NOT ST_IsEmpty(rounded)
       THEN rounded ELSE ST_Force2D(geometry) END AS geometry
FROM ch;

-- One row per profile point: distance along the run and height. Made for line charts.
CREATE OR REPLACE TABLE run_profile AS
SELECT run_id,
       seq,
       round((seq - 1) * res, 1) AS distance_m,
       elevation_m
FROM (
  SELECT id AS run_id,
         elevationProfile.resolution AS res,
         unnest(elevationProfile.heights) AS elevation_m,
         unnest(range(1, len(elevationProfile.heights) + 1)) AS seq
  FROM runs_world
  WHERE id IN (SELECT id FROM runs) AND elevationProfile IS NOT NULL
);

CREATE OR REPLACE TABLE lifts AS
WITH ch AS (
  SELECT *,
         home_place(places)  AS place,
         home_area(skiAreas) AS area,
         ST_GeometryType(geometry) = 'LINESTRING' AS is_line
  FROM lifts_world
  WHERE shown(places, skiAreas)
)
SELECT
  id,
  name,
  ref,
  liftType AS lift_type,
  status,
  capacity,                 -- people per hour
  occupancy,                -- people per carrier
  duration AS duration_s,
  bubble,
  heating,
  detachable,
  area.properties.name AS ski_area,
  area.properties.id   AS ski_area_id,
  list_transform(skiAreas, lambda a: a.properties.id) AS ski_area_ids,
  place.iso3166_1Alpha2       AS country,
  canton_of(place)            AS canton,
  place.localized.en.locality AS locality,
  CASE WHEN is_line THEN round(ST_Length_Spheroid(geometry), 1) END AS length_m,
  CASE WHEN is_line THEN round(least(ST_Z(ST_StartPoint(geometry)), ST_Z(ST_EndPoint(geometry))), 1) END AS bottom_m,
  CASE WHEN is_line THEN round(greatest(ST_Z(ST_StartPoint(geometry)), ST_Z(ST_EndPoint(geometry))), 1) END AS top_m,
  geometry
FROM ch;

CREATE OR REPLACE TABLE ski_areas AS
WITH ch AS (
  SELECT *, ch_place(places) AS place
  FROM ski_areas_world
  WHERE ch_place(places) IS NOT NULL
),
run_stats AS (
  SELECT area_id,
         mode(canton) FILTER (country = 'CH')                  AS canton,   -- where most of its Swiss runs are
         -- the other countries it has runs in, as 'FR' or 'AT, IT'
         nullif(array_to_string(list_sort(list_distinct(list(country) FILTER (country <> 'CH'))), ', '), '') AS also_in,
         count(*)                                              AS downhill_runs,
         round(sum(length_m) / 1000, 1)                        AS downhill_km,
         round(coalesce(sum(length_m) FILTER (country = 'CH'), 0) / 1000, 1) AS downhill_km_swiss,
         round(coalesce(sum(length_m) FILTER (colour = 'blue'),   0) / 1000, 1) AS blue_km,
         round(coalesce(sum(length_m) FILTER (colour = 'red'),    0) / 1000, 1) AS red_km,
         round(coalesce(sum(length_m) FILTER (colour = 'black'),  0) / 1000, 1) AS black_km,
         round(coalesce(sum(length_m) FILTER (colour = 'yellow'), 0) / 1000, 1) AS yellow_km
  FROM (SELECT unnest(ski_area_ids) AS area_id, length_m, colour, canton, country FROM runs WHERE downhill)
  GROUP BY area_id
),
lift_stats AS (
  SELECT area_id, count(*) AS lifts
  FROM (SELECT unnest(ski_area_ids) AS area_id FROM lifts)
  GROUP BY area_id
)
SELECT
  ch.id,
  ch.name,
  ch.activities,
  ch.status,
  coalesce(rs.canton, replace(ch.place.iso3166_2, 'CH-', '')) AS canton,
  CASE WHEN rs.downhill_km - rs.downhill_km_swiss >= 1 THEN rs.also_in END AS also_in,   -- not for a run's last metres over the border
  ch.place.localized.en.locality         AS locality,
  round(ch.statistics.minElevation)      AS bottom_m,
  round(ch.statistics.maxElevation)      AS top_m,
  coalesce(ls.lifts, 0)                  AS lifts,
  coalesce(rs.downhill_runs, 0)          AS downhill_runs,
  coalesce(rs.downhill_km, 0)            AS downhill_km,
  coalesce(rs.downhill_km_swiss, 0)      AS downhill_km_swiss,
  rs.blue_km,
  rs.red_km,
  rs.black_km,
  rs.yellow_km,
  ch.websites[1]                         AS website,
  ch.wikidataID                          AS wikidata_id,
  round(ST_X(ST_Centroid(ch.geometry)), 5) AS lon,
  round(ST_Y(ST_Centroid(ch.geometry)), 5) AS lat,
  ch.geometry
FROM ch
LEFT JOIN run_stats  rs ON rs.area_id = ch.id
LEFT JOIN lift_stats ls ON ls.area_id = ch.id;
