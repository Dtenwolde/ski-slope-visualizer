-- The Swiss tables alone, as one file: small enough to send, and what scripts/ski/dux.sql reads.
-- Run from the project root:  duckdb data/ski.duckdb -f scripts/ski/share.sql
-- Close the file in DUX first: while DUX has it open, nothing else can.
LOAD spatial;
ATTACH 'data/swiss-ski.duckdb' AS share;
CREATE OR REPLACE TABLE share.runs          AS FROM runs;
CREATE OR REPLACE TABLE share.lifts         AS FROM lifts;
CREATE OR REPLACE TABLE share.ski_areas     AS FROM ski_areas;
CREATE OR REPLACE TABLE share.run_profile   AS FROM run_profile;
CREATE OR REPLACE TABLE share.run_segments  AS FROM run_segments;
CREATE OR REPLACE TABLE share.node          AS FROM node;
CREATE OR REPLACE TABLE share.hop           AS FROM hop;
CREATE OR REPLACE TABLE share.snow_station  AS FROM snow_station;
CREATE OR REPLACE TABLE share.ski_area_snow AS FROM ski_area_snow;
DETACH share;
