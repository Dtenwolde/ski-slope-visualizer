-- Derived tables, after scripts/ski/prepare.sql:
--   run_segments  each run cut into stretches of one steepness class, with the way each faces
--   node, hop     lifts and runs as a graph, for routing, with the time each hop takes
--   runs.described  for a run without a name: where it leads, in a few words
--   snow_station  SLF's measured snow depths (a snapshot, see scripts/ski/fetch.sh)
--   ski_area_snow the nearest of those stations for each ski area
-- Run from the project root:  duckdb data/ski.duckdb -f scripts/ski/derive.sql
--
-- Lengths, distances and fractions along a line are taken in the Swiss grid (LV95, metres).

LOAD spatial;
SET geometry_always_xy = true;

------------------------------------------------------------------------------------------
-- A share of a run's length, in metres and in degrees
------------------------------------------------------------------------------------------
-- The page is not sent the shape of a stretch of a run, or of a hop along one: it is sent
-- where the piece begins and ends as shares of the run's length, and cuts it out of the
-- run's own line (ST_LineSubstring). That line is in longitude and latitude, where a share
-- of the length is not the same share as in metres: a degree of longitude is only 0.69 of
-- a degree of latitude here. run_scale has, for every vertex of a run's line, how far along
-- it lies in both, and share_in_degrees turns a share in metres into the share in degrees
-- that is the same point, in millionths of the line: whole numbers pack far smaller than
-- decimals, and a millionth of the longest run is under two centimetres.
CREATE OR REPLACE TEMP TABLE run_scale AS
WITH line AS (
  SELECT id,
         json_extract(ST_AsGeoJSON(geometry), '$.coordinates')::DOUBLE[][]       AS d,
         json_extract(ST_AsGeoJSON(lv95(geometry)), '$.coordinates')::DOUBLE[][] AS m
  FROM runs
  WHERE geometry_type = 'LINESTRING'
),
piece AS (
  SELECT id, i,
         sqrt((m[i + 1][1] - m[i][1]) ** 2 + (m[i + 1][2] - m[i][2]) ** 2) AS in_m,
         sqrt((d[i + 1][1] - d[i][1]) ** 2 + (d[i + 1][2] - d[i][2]) ** 2) AS in_d
  FROM line, unnest(range(1, len(d))) AS t(i)
),
so_far AS (
  SELECT id, i, sum(in_m) OVER w AS m, sum(in_d) OVER w AS d
  FROM piece WINDOW w AS (PARTITION BY id ORDER BY i)
)
SELECT id, [0.0] || list(m ORDER BY i) AS metres, [0.0] || list(d ORDER BY i) AS degrees
FROM so_far
GROUP BY id;

-- The vertex at or before `s` metres along; the share in degrees of the point `s` metres along.
CREATE OR REPLACE MACRO vertex_before(metres, s) AS
  greatest(1, least(len(metres) - 1, len(list_filter(metres, lambda x: x <= s))));
CREATE OR REPLACE MACRO share_at(metres, degrees, s, k) AS
  (degrees[k] + (degrees[k + 1] - degrees[k])
     * CASE WHEN metres[k + 1] > metres[k] THEN (s - metres[k]) / (metres[k + 1] - metres[k]) ELSE 0 END)
  / nullif(degrees[-1], 0);
CREATE OR REPLACE MACRO share_in_degrees(metres, degrees, f) AS
  round(1e6 * greatest(0, least(1, share_at(metres, degrees, f * metres[-1], vertex_before(metres, f * metres[-1])))))::INTEGER;

------------------------------------------------------------------------------------------
-- Steepness along the run
------------------------------------------------------------------------------------------
-- The profile has one height every `res` metres (about 25). A single step is noisy, so
-- the gradient of a step is taken over the steps around it (up to three, about 75 m), and
-- neighbouring steps of one class become one stretch.
--
-- Classes follow the Swiss piste guideline: 2 is what a blue run may have (up to 25 %),
-- 3 a red one (up to 40 %), 4 and 5 are black territory.
--
-- aspect_deg is the compass bearing a stretch descends in: the mean over its steps, each
-- taken over the same 75 m as its gradient. Of the length that slopes at all, 92 % heads
-- within 45 degrees of its stretch's bearing, so the stretches are not cut any finer for it.
-- Together with the gradient it says how the sun strikes the stretch (the page's "Sun").
CREATE OR REPLACE TABLE run_segments AS
WITH line AS (
  SELECT r.id AS run_id, r.ski_area_id,
         lv95(r.geometry)                AS g,
         w.elevationProfile.heights      AS h,
         w.elevationProfile.resolution   AS res
  FROM runs r JOIN runs_world w USING (id)
  WHERE r.geometry_type = 'LINESTRING' AND len(w.elevationProfile.heights) >= 2
),
around AS (   -- for each step, the two heights its gradient is taken between
  SELECT run_id, i, g, h, res, greatest(i - 1, 1) AS lo, least(i + 2, len(h)) AS hi
  FROM line, unnest(range(1, len(h))) AS t(i)
),
step AS (
  SELECT run_id, i,
         100 * abs(h[lo] - h[hi]) / ((hi - lo) * res) AS slope_pct,
         -- from the higher of the two points to the lower, in radians from north
         CASE WHEN h[lo] >= h[hi]
              THEN ST_Azimuth(ST_LineInterpolatePoint(g, (lo - 1) / (len(h) - 1)), ST_LineInterpolatePoint(g, (hi - 1) / (len(h) - 1)))
              ELSE ST_Azimuth(ST_LineInterpolatePoint(g, (hi - 1) / (len(h) - 1)), ST_LineInterpolatePoint(g, (lo - 1) / (len(h) - 1)))
         END AS heading
  FROM around
),
classed AS (
  SELECT *,
         CASE WHEN slope_pct < 15 THEN 1 WHEN slope_pct < 25 THEN 2 WHEN slope_pct < 40 THEN 3
              WHEN slope_pct < 60 THEN 4 ELSE 5 END AS steepness
  FROM step
),
marked AS (   -- a stretch begins where the class changes
  SELECT *,
         sum((steepness IS DISTINCT FROM previous)::INTEGER) OVER (PARTITION BY run_id ORDER BY i) AS seq
  FROM (SELECT *, lag(steepness) OVER (PARTITION BY run_id ORDER BY i) AS previous FROM classed)
),
stretch AS (
  SELECT run_id, seq, any_value(steepness) AS steepness, avg(slope_pct) AS slope_pct,
         (degrees(atan2(sum(sin(heading)), sum(cos(heading)))) + 360) % 360 AS aspect_deg,
         min(i) AS first_step, max(i) AS last_step
  FROM marked
  GROUP BY run_id, seq
)
SELECT s.run_id,
       l.ski_area_id,
       s.seq,
       s.steepness,
       round(s.slope_pct, 1)                      AS slope_pct,
       round(s.aspect_deg)                        AS aspect_deg,
       round((s.first_step - 1) * l.res)          AS from_m,
       round(s.last_step * l.res)                 AS to_m,
       -- where it begins and ends along the run's line, in millionths, for the page to cut it out
       share_in_degrees(c.metres, c.degrees, (s.first_step - 1) / (len(l.h) - 1)) AS f0,
       share_in_degrees(c.metres, c.degrees, s.last_step / (len(l.h) - 1))        AS f1,
       -- and the shape itself, which stays in this database
       ST_Transform(ST_LineSubstring(l.g, (s.first_step - 1) / (len(l.h) - 1), s.last_step / (len(l.h) - 1)),
                    'EPSG:2056', 'EPSG:4326')     AS geometry
FROM stretch s JOIN line l USING (run_id) LEFT JOIN run_scale c ON c.id = s.run_id;

------------------------------------------------------------------------------------------
-- Lifts and runs as a graph
------------------------------------------------------------------------------------------
-- node: a place where one can change from one lift or run to another.
-- hop:  a piece of a run between two such places (downhill), a lift (uphill, and downhill
--       too where cabins carry people down), or a few metres on foot.
-- hop.level says what a skier has to accept to use it: 0 a lift up or a few steps,
--       1 a green or blue run, 2 red, 3 black, 4 an itinerary or a run of unknown
--       difficulty, 5 riding a cabin or a train down.
--
-- hop.seconds is a rough time for it, without queues or breaks: a lift at its own ride time
--       where OpenStreetMap has one, else at the usual speed of its kind; a piste at a steady
--       20 km/h, an itinerary at 12 km/h, steps on foot at 4 km/h.
--
-- OpenStreetMap does not always join a run to the lift it starts at, so ends that lie within
-- 30 m of each other are taken for one place, and a run passes a place that lies within 30 m
-- of its line. A lift station is a large building beside a piste that is mapped as a centre
-- line (only 72 % of top stations have a run within 30 m), so a station also joins every run
-- within 60 m, and the nearest run within 150 m.

CREATE OR REPLACE TEMP TABLE piste AS            -- top first
SELECT id, name, ref, colour, ski_area_id, oneway,
       top_first,                                -- false: the line as the page has it runs uphill
       heights,                                  -- along the line as mapped, evenly spread
       CASE WHEN top_first THEN g ELSE ST_Reverse(g) END AS g
FROM (SELECT r.*, lv95(r.geometry) AS g, w.elevationProfile.heights AS heights
      FROM runs r LEFT JOIN runs_world w ON w.id = r.id
      WHERE r.downhill AND r.geometry_type = 'LINESTRING');

-- The height at a share of the way along such a list: between the two heights it falls between.
CREATE OR REPLACE MACRO height_between(h, p) AS
  h[1 + floor(p)::INTEGER] + (p - floor(p)) * (h[least(len(h), 2 + floor(p)::INTEGER)] - h[1 + floor(p)::INTEGER]);
CREATE OR REPLACE MACRO height_at(h, share) AS
  round(height_between(h, greatest(0, least(1, share)) * (len(h) - 1)))::INTEGER;

-- A railway comes as many short pieces of track (the Wengernalp line alone as about 120),
-- and the heights along it are read off a terrain model, which is wrong by metres at
-- cuttings and bridges. Over a short or level piece that is enough to turn up into down,
-- so such a piece is ridden either way as a lift; otherwise a train up a mountain would
-- end at the first piece that seems to point the other way. Only a piece of 150 m or more
-- that rises 10 m or more, and by 2.5 % or more, counts as going down in one direction.
-- How fast lifts run, from those anywhere in the world that carry a ride time: the median
-- by kind, and for chair lifts and the like by whether the chairs detach (4.6 m/s against
-- 2.1 m/s). Ride times that give a speed no lift has (under 0.3 or over 12 m/s) are typing
-- errors and are left out; a kind with fewer than 30 good ones (funiculars) gets none.
CREATE OR REPLACE TEMP TABLE lift_speed AS
SELECT liftType AS lift_type, detachable, grouping(detachable) = 1 AS any_grip, median(m / duration) AS mps
FROM (SELECT liftType, detachable, duration, ST_Length_Spheroid(geometry) AS m
      FROM lifts_world
      WHERE duration > 0 AND status = 'operating' AND ST_GeometryType(geometry) = 'LINESTRING')
WHERE m / duration BETWEEN 0.3 AND 12
GROUP BY GROUPING SETS ((liftType, detachable), (liftType))
HAVING count(*) >= 30;

CREATE OR REPLACE TEMP TABLE lift_line AS        -- bottom first
SELECT id, name, lift_type, ski_area_id,
       -- metres per second: its own ride time if that is believable, else the usual for its kind
       coalesce(CASE WHEN duration_s > 0 AND length_m / duration_s BETWEEN 0.3 AND 12 THEN length_m / duration_s END,
                (SELECT mps FROM lift_speed s WHERE s.lift_type = l.lift_type AND NOT s.any_grip AND s.detachable = l.detachable),
                (SELECT mps FROM lift_speed s WHERE s.lift_type = l.lift_type AND s.any_grip),
                CASE lift_type WHEN 'funicular' THEN 5 WHEN 'railway' THEN 5.5 ELSE 2.5 END) AS mps,
       -- The pieces of a railway have no names. A place along the track is called by its village.
       CASE WHEN name IS NULL AND lift_type = 'railway' THEN 'Railway' || coalesce(' at ' || locality, '') END AS track_label,
       lift_type IN ('cable_car', 'gondola', 'funicular', 'railway', 'mixed_lift') AS rides_down,
       coalesce(lift_type = 'railway' AND (ST_Length(g) < 150 OR rise < 10 OR rise < 0.025 * ST_Length(g)), false) AS level_track,
       bottom_first,                             -- false: the line as the page has it runs downhill
       round(CASE WHEN bottom_first THEN z_start ELSE z_end END)::INTEGER AS bottom_z,
       round(CASE WHEN bottom_first THEN z_end ELSE z_start END)::INTEGER AS top_z,
       CASE WHEN bottom_first THEN g ELSE ST_Reverse(g) END AS g
FROM (SELECT *, lv95(geometry) AS g,
             ST_Z(ST_StartPoint(geometry)) AS z_start, ST_Z(ST_EndPoint(geometry)) AS z_end,
             ST_Z(ST_StartPoint(geometry)) <= ST_Z(ST_EndPoint(geometry)) AS bottom_first,
             abs(ST_Z(ST_StartPoint(geometry)) - ST_Z(ST_EndPoint(geometry))) AS rise
      FROM lifts
      WHERE status = 'operating' AND ski_area_id IS NOT NULL) l;

-- Where runs cross or merge without sharing an end.
CREATE OR REPLACE TEMP TABLE crossing AS
WITH part AS (
  SELECT unnest(ST_Dump(ST_Intersection(a.g, b.g)), recursive := true)
  FROM piste a JOIN piste b ON a.id < b.id AND ST_Intersects(a.g, b.g)
)
SELECT geom AS p FROM part WHERE ST_GeometryType(geom) = 'POINT'
UNION ALL
SELECT ST_StartPoint(geom) FROM part WHERE ST_GeometryType(geom) = 'LINESTRING'
UNION ALL
SELECT ST_EndPoint(geom) FROM part WHERE ST_GeometryType(geom) = 'LINESTRING';

CREATE OR REPLACE TEMP TABLE place AS
WITH p AS (
  SELECT 1 AS priority, 'lift top' AS kind, id AS feature, name || ' (top station)' AS label, ST_EndPoint(g) AS p FROM lift_line
  UNION ALL
  SELECT 2, 'lift bottom', id, name || ' (bottom station)', ST_StartPoint(g) FROM lift_line
  UNION ALL
  SELECT 3, 'run bottom', id, 'End of ' || coalesce(name, 'run ' || ref), ST_EndPoint(g) FROM piste
  UNION ALL
  SELECT 4, 'run top', id, 'Top of ' || coalesce(name, 'run ' || ref), ST_StartPoint(g) FROM piste
  UNION ALL
  SELECT 5, 'crossing', NULL, NULL, p FROM crossing
  UNION ALL
  SELECT 6, 'track', id, track_label, unnest([ST_StartPoint(g), ST_EndPoint(g)]) FROM lift_line WHERE track_label IS NOT NULL
)
-- Points within 30 m of each other are one place. Which points end up together does not
-- depend on the order the engine reads them in, but the number a group is given might, so
-- the places are numbered by their westernmost point instead.
SELECT * EXCLUDE (cluster, corner), dense_rank() OVER (ORDER BY corner) AS node
FROM (SELECT *, min((ST_X(p), ST_Y(p))) OVER (PARTITION BY cluster) AS corner
      FROM (SELECT *, ST_ClusterDBSCAN(p, 30, 1) OVER () AS cluster FROM p));

-- Everything below is the same on every build from the same input, down to the last digit,
-- so that a file of which nothing changed keeps its hash (see export.sql) and a browser
-- does not fetch it again. Hence the fixed order in which the points of a place are
-- averaged, and a second thing to sort by wherever two rows could tie.
CREATE OR REPLACE TABLE node AS
SELECT node                                                    AS id,
       coalesce(label, 'Junction')                             AS label,
       round(ST_X(ST_Transform(c, 'EPSG:2056', 'EPSG:4326')), 6) AS lon,
       round(ST_Y(ST_Transform(c, 'EPSG:2056', 'EPSG:4326')), 6) AS lat,
       c                                                       AS p_lv95
FROM (SELECT node,
             arg_min(label, (priority, label)) FILTER (label IS NOT NULL)    AS label,
             ST_Centroid(ST_Collect(list(p ORDER BY ST_X(p), ST_Y(p))))      AS c
      FROM place
      GROUP BY node);

-- The places along each run, in the order one passes them: its own ends, and whatever
-- else lies near its line.
CREATE OR REPLACE TEMP TABLE along AS
WITH own AS (
  SELECT feature AS run_id, node, CASE kind WHEN 'run top' THEN 0.0 ELSE 1.0 END AS f
  FROM place WHERE kind IN ('run top', 'run bottom')
),
candidate AS (
  SELECT r.id AS run_id, n.id AS node,
         ST_LineLocatePoint(r.g, n.p_lv95) AS f,
         ST_Distance(r.g, n.p_lv95)        AS d,
         n.id IN (SELECT node FROM place WHERE kind IN ('lift top', 'lift bottom')) AS is_station
  FROM piste r JOIN node n ON ST_DWithin(r.g, n.p_lv95, 150)
),
near AS (
  SELECT run_id, node, f
  FROM (SELECT *, row_number() OVER (PARTITION BY node ORDER BY d, run_id) AS nearest FROM candidate)
  WHERE d <= 30 OR (is_station AND (d <= 60 OR nearest = 1))
),
every AS (
  SELECT * FROM own
  UNION ALL
  SELECT * FROM near ANTI JOIN own USING (run_id, node)
)
SELECT run_id, node, min(f) AS f FROM every GROUP BY run_id, node;

-- Four runs in ten have no name in OpenStreetMap, and most of those no number either.
-- They are mostly short links, so say where they lead: the lift or the named run at their
-- lower end, failing that the one at their upper end.
CREATE OR REPLACE TEMP TABLE station AS
SELECT p.node, p.kind, l.id AS lift_id, l.name
FROM place p JOIN lift_line l ON l.id = p.feature
WHERE p.kind IN ('lift top', 'lift bottom') AND l.name IS NOT NULL;

CREATE OR REPLACE TEMP TABLE run_described AS
WITH lift_below AS (
  SELECT a.run_id, s.lift_id, s.name, a.f
  FROM along a JOIN station s ON s.node = a.node AND s.kind = 'lift bottom' WHERE a.f >= 0.85
),
lift_above AS (
  SELECT a.run_id, s.lift_id, s.name, a.f
  FROM along a JOIN station s ON s.node = a.node AND s.kind = 'lift top' WHERE a.f <= 0.15
),
meets AS (   -- the named runs that pass through an end of the run
  SELECT a.run_id, a.f, r.name, ST_Length(r.g) AS len
  FROM along a JOIN along o ON o.node = a.node AND o.run_id <> a.run_id JOIN piste r ON r.id = o.run_id
  WHERE a.f IN (0, 1) AND r.name IS NOT NULL
)
SELECT u.id AS run_id,
       coalesce(
         (SELECT 'along the lift ' || min(b.name) FROM lift_below b JOIN lift_above t USING (run_id, lift_id) WHERE b.run_id = u.id),
         -- two lifts at one station, two runs of one length: the first by name
         (SELECT 'to the lift ' || arg_min(name, (-f, name)) FROM lift_below WHERE run_id = u.id),
         (SELECT 'to the run ' || arg_min(name, (-len, name)) FROM meets WHERE run_id = u.id AND f = 1),
         (SELECT 'from the lift ' || arg_min(name, (f, name)) FROM lift_above WHERE run_id = u.id),
         (SELECT 'from the run ' || arg_min(name, (-len, name)) FROM meets WHERE run_id = u.id AND f = 0)) AS described
FROM piste u
WHERE u.name IS NULL;

ALTER TABLE runs ADD COLUMN IF NOT EXISTS described VARCHAR;
UPDATE runs SET described = NULL;
UPDATE runs SET described = d.described FROM run_described d WHERE d.run_id = runs.id;

CREATE OR REPLACE TEMP TABLE run_hop AS
SELECT a.run_id, a.node AS src, a.next_node AS dst, a.f AS f0, a.next_f AS f1,
       (a.next_f - a.f) * ST_Length(r.g) AS length_m
FROM (SELECT *, lead(node) OVER w AS next_node, lead(f) OVER w AS next_f
      FROM along WINDOW w AS (PARTITION BY run_id ORDER BY f, node)) a
JOIN piste r ON r.id = a.run_id
WHERE a.next_node IS NOT NULL;

CREATE OR REPLACE TABLE hop AS
WITH run_part AS (
  SELECT h.src, h.dst, 'run' AS kind, r.id AS feature_id, r.name, r.ref, d.described, r.colour, NULL AS lift_type,
         CASE r.colour WHEN 'green' THEN 1 WHEN 'blue' THEN 1 WHEN 'red' THEN 2 WHEN 'black' THEN 3 ELSE 4 END AS level,
         h.length_m,
         CASE WHEN r.colour IN ('green', 'blue', 'red', 'black') THEN 20 ELSE 12 END / 3.6 AS mps,
         CASE WHEN h.f1 > h.f0 THEN ST_LineSubstring(r.g, h.f0, h.f1) END AS g,
         -- the same piece for the page: millionths along the run's line as mapped, and whether
         -- the skier goes against that line
         CASE WHEN h.f1 > h.f0 THEN share_in_degrees(c.metres, c.degrees, CASE WHEN r.top_first THEN h.f0 ELSE 1 - h.f1 END) END AS g0,
         CASE WHEN h.f1 > h.f0 THEN share_in_degrees(c.metres, c.degrees, CASE WHEN r.top_first THEN h.f1 ELSE 1 - h.f0 END) END AS g1,
         NOT r.top_first AS backwards,
         -- for the heights along a route: where the piece lies in the run's list of heights,
         -- in millionths of the line as mapped, and how high it starts and ends
         round(1e6 * CASE WHEN r.top_first THEN h.f0 ELSE 1 - h.f1 END)::INTEGER AS m0,
         round(1e6 * CASE WHEN r.top_first THEN h.f1 ELSE 1 - h.f0 END)::INTEGER AS m1,
         height_at(r.heights, CASE WHEN r.top_first THEN h.f0 ELSE 1 - h.f0 END) AS z0,
         height_at(r.heights, CASE WHEN r.top_first THEN h.f1 ELSE 1 - h.f1 END) AS z1,
         r.oneway
  FROM run_hop h JOIN piste r ON r.id = h.run_id LEFT JOIN run_described d ON d.run_id = r.id
       LEFT JOIN run_scale c ON c.id = r.id
),
lift_end AS (
  SELECT feature,
         any_value(node) FILTER (kind = 'lift bottom') AS bottom,
         any_value(node) FILTER (kind = 'lift top')    AS top
  FROM place WHERE kind IN ('lift bottom', 'lift top') GROUP BY feature
),
every AS (
  -- a run, downhill
  SELECT src, dst, kind, feature_id, name, ref, described, colour, lift_type, level, length_m, mps, g, g0, g1, backwards, m0, m1, z0, z1 FROM run_part WHERE length_m >= 15
  UNION ALL
  -- the few runs mapped as two-way
  SELECT dst, src, kind, feature_id, name, ref, described, colour, lift_type, level, length_m, mps, ST_Reverse(g), g0, g1, NOT backwards, m0, m1, z1, z0 FROM run_part WHERE length_m >= 15 AND NOT oneway
  UNION ALL
  -- places less than 15 m apart along a run: a few steps, either way
  SELECT src, dst, 'walk', NULL, NULL, NULL, NULL, NULL, NULL, 0, length_m, 4 / 3.6, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL FROM run_part WHERE length_m < 15
  UNION ALL
  SELECT dst, src, 'walk', NULL, NULL, NULL, NULL, NULL, NULL, 0, length_m, 4 / 3.6, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL FROM run_part WHERE length_m < 15
  UNION ALL
  -- a lift, up: the whole of its line
  SELECT e.bottom, e.top, 'lift', l.id, l.name, NULL, NULL, NULL, l.lift_type, 0, ST_Length(l.g), l.mps, l.g, 0, 1000000, NOT l.bottom_first,
         NULL, NULL, l.bottom_z, l.top_z
  FROM lift_line l JOIN lift_end e ON e.feature = l.id
  UNION ALL
  -- cabins and trains also carry people down; a level piece of track is a lift either way
  SELECT e.top, e.bottom, CASE WHEN l.level_track THEN 'lift' ELSE 'ride down' END, l.id, l.name, NULL, NULL, NULL, l.lift_type,
         CASE WHEN l.level_track THEN 0 ELSE 5 END, ST_Length(l.g), l.mps, ST_Reverse(l.g), 0, 1000000, l.bottom_first,
         NULL, NULL, l.top_z, l.bottom_z
  FROM lift_line l JOIN lift_end e ON e.feature = l.id WHERE l.rides_down
)
-- g0, g1, backwards: the hop's shape for the page, which cuts it out of the run's or the
-- lift's line between those two millionths of its length and turns it round if `backwards`.
-- Without them (a few steps on foot) it is the straight line between the two places.
-- z0, z1: how high the hop starts and ends, in metres. m0, m1: for a run, the part of its
-- heights (run_profile) the hop covers, from which the page draws the profile of a route.
SELECT row_number() OVER (ORDER BY src, dst, kind, feature_id, length_m, g0) AS id,
       e.src, e.dst, e.kind, e.feature_id, e.name, e.ref, e.described, e.colour, e.lift_type, e.level,
       round(e.length_m, 1) AS length_m,
       round(e.length_m / e.mps)::INTEGER AS seconds,
       e.g0, e.g1, e.backwards, e.m0, e.m1, e.z0, e.z1,
       ST_Transform(coalesce(e.g, ST_MakeLine(a.p_lv95, b.p_lv95)), 'EPSG:2056', 'EPSG:4326') AS geometry
FROM every e JOIN node a ON a.id = e.src JOIN node b ON b.id = e.dst
WHERE e.src <> e.dst;

ALTER TABLE node DROP COLUMN p_lv95;

------------------------------------------------------------------------------------------
-- Measured snow: SLF's stations, and the nearest one for each ski area
------------------------------------------------------------------------------------------
-- A snapshot from the day scripts/ski/fetch.sh ran. Source: WSL Institute for Snow and
-- Avalanche Research SLF (CC BY 4.0), https://www.slf.ch
CREATE OR REPLACE TABLE snow_station AS
SELECT s.code, s.label AS name, s.lon, s.lat, s.elevation AS elevation_m,
       d.snow_depth_cm, d.new_snow_cm, d.measured_on
FROM read_json('data/raw/slf-stations/stations.json') s
JOIN (SELECT station_code,
             arg_max(HS, measure_date)::DOUBLE    AS snow_depth_cm,
             arg_max(HN_1D, measure_date)::DOUBLE AS new_snow_cm,
             max(measure_date)::DATE              AS measured_on
      -- the columns are spelled out so that a day without measurements (an empty list) still builds
      FROM read_json('data/raw/slf-daily-snow/daily-snow.json',
                     columns = {station_code: 'VARCHAR', measure_date: 'TIMESTAMP', HS: 'DOUBLE', HN_1D: 'DOUBLE'})
      GROUP BY station_code) d ON d.station_code = s.code
WHERE d.snow_depth_cm IS NOT NULL;

CREATE OR REPLACE TABLE ski_area_snow AS
SELECT a.id AS ski_area_id,
       arg_min(s.name, d)            AS snow_station,
       arg_min(s.elevation_m, d)     AS snow_station_m,
       round(min(d) / 1000, 1)       AS snow_station_km,
       arg_min(s.snow_depth_cm, d)   AS snow_depth_cm,
       arg_min(s.new_snow_cm, d)     AS new_snow_cm,
       arg_min(s.measured_on, d)     AS snow_measured_on
FROM (SELECT a.id, s.code, ST_Distance(lv95(ST_Point(a.lon, a.lat)), lv95(ST_Point(s.lon, s.lat))) AS d
      FROM ski_areas a, snow_station s) x
JOIN ski_areas a ON a.id = x.id
JOIN snow_station s ON s.code = x.code
WHERE x.d <= 15000
GROUP BY a.id;
