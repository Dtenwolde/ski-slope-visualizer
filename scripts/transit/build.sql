-- The stops of public transport, for getting to a ride or a hike and back from where it
-- ends: out of the Federal Office of Transport's list (scripts/transit/fetch.sh), what
-- the page reads, web/data/transit/stops.parquet and its manifest.json. The cycling, the
-- mountain bike and the hiking mode share the one file (web/js/kits/routes/transit.js).
-- Fails when the result looks broken, so that a bad file upstream stops the build and the
-- page that is up stays up. Run from the project root:
--   duckdb -f scripts/transit/build.sql
INSTALL spatial; LOAD spatial;
SET geometry_always_xy = true;
SET VARIABLE source = 'data/raw/bav-haltestellen/Betriebspunkt.csv';
SET VARIABLE target = 'web/data/transit';

-- The list is of every point the railways and buses are run by, of seventeen kinds: a
-- junction, a siding and a border crossing are in it too. Kept is where passengers get on
-- and off ('VP', a stop; 'VPG', a stop that handles goods as well), as far as it is in use
-- on the day of the build: a stop for one event comes and goes with it. Not kept are the
-- six places where cars are driven onto a train ("Kandersteg Autoverlad"): they are
-- stops in the list, and nobody on foot or with a bicycle gets on there.
--   number  the stop's number in the register, which a timetable knows it by: 8507000
--   name    as the timetable has it: "Bern", "Grindelwald, Bahnhof"
--   means   what stops there, a letter each: A bus, B train, C tram, D metro, E rack
--           railway, F funicular, G cable car, H chairlift, I boat, J lift
--   x, y    longitude and latitude in hundred-thousandths of a degree (about a metre):
--           whole numbers pack nearly a fifth smaller than the degrees themselves
-- The file is on the Swiss grid (LV95, metres).
CREATE OR REPLACE TABLE stop AS
SELECT number, name, means, round(ST_X(place) * 1e5)::INTEGER AS x, round(ST_Y(place) * 1e5)::INTEGER AS y, place
FROM (SELECT Nummer::INTEGER AS number, trim(Name) AS name, Verkehrsmittel_Code AS means,
             ST_Transform(ST_Point(E::DOUBLE, N::DOUBLE), 'EPSG:2056', 'OGC:CRS84') AS place,
             strptime(Gueltigkeit_BeginnGueltigkeit, '%Y%m%d')::DATE AS since,
             strptime(Gueltigkeit_EndeGueltigkeit, '%Y%m%d')::DATE AS until
      FROM read_csv(getvariable('source'), all_varchar = true)
      WHERE Betriebspunkttyp_Code IN ('VP', 'VPG') AND Verkehrsmittel_Code IS NOT NULL AND NOT suffix(trim(Name), ' Autoverlad'))
WHERE coalesce(since, current_date) <= current_date AND coalesce(until, current_date) >= current_date;

-- In the order of a curve that fills the country: stops that lie together stand together,
-- the stops of one village with their like names, which packs a little smaller still
-- than the order of the names. COMPRESSION_LEVEL 19: see scripts/routes/export.sql.
COPY (SELECT number, name, means, x, y FROM stop
      ORDER BY ST_Hilbert(place, {min_x: 5.9, min_y: 45.8, max_x: 10.5, max_y: 47.9}::BOX_2D), number)
  TO (getvariable('target') || '/stops.parquet') (FORMAT parquet, COMPRESSION zstd, COMPRESSION_LEVEL 19);

-- What the file holds, by a hash of its bytes: see scripts/ski/export.sql.
COPY (SELECT parse_filename(filename) AS file, sha256(content) AS hash, size AS bytes
      FROM read_blob(getvariable('target') || '/*.parquet')
      ORDER BY file)
  TO (getvariable('target') || '/manifest.json') (FORMAT json, ARRAY true);

-- The least that is expected of it.
CREATE OR REPLACE TEMP MACRO built() AS TABLE FROM read_parquet(getvariable('target') || '/stops.parquet');
SELECT what, found, at_least,
       CASE WHEN found >= at_least THEN 'ok'
            ELSE error(format('{}: found {}, expected at least {}', what, found, at_least)) END AS verdict
FROM (VALUES
  ('stops',                           (SELECT count(*) FROM built()), 20000),
  ('stops with a name and a number',  (SELECT count(*) FROM built() WHERE length(name) > 0 AND number BETWEEN 1000000 AND 9999999), (SELECT count(*) FROM built())),
  ('numbers that are one stop each',  (SELECT count(DISTINCT number) FROM built()), (SELECT count(*) FROM built())),
  ('stops in or near Switzerland',    (SELECT count(*) FROM built() WHERE x BETWEEN 550000 AND 1100000 AND y BETWEEN 4550000 AND 4800000), (SELECT count(*) FROM built())),
  -- the page has a word for each of these means; a stop of another is "a stop" to it
  ('stops of means that are known',   (SELECT count(*) FROM built() WHERE regexp_full_match(means, '[A-J]+')), (SELECT (0.99 * count(*))::INTEGER FROM built())),
  ('railway stations',                (SELECT count(*) FROM built() WHERE contains(means, 'B')), 1500),
  -- the grid was read the right way round: Bern's station lies where Bern does
  ('Bern, where it is',               (SELECT count(*) FROM built() WHERE number = 8507000 AND name = 'Bern' AND abs(x - 743900) < 300 AND abs(y - 4694900) < 300), 1),
  ('files in the list for the page',  (SELECT count(*) FROM read_json(getvariable('target') || '/manifest.json') WHERE bytes > 0 AND len(hash) = 64), 1)
) AS t(what, found, at_least);
