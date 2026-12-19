-- PostGIS geography columns, GiST spatial indexes, and non-destructive timestamp backfill
CREATE EXTENSION IF NOT EXISTS postgis;
--> statement-breakpoint
ALTER TABLE "campuses" ADD COLUMN IF NOT EXISTS "center_geog" geography(Point, 4326);
--> statement-breakpoint
ALTER TABLE "places" ADD COLUMN IF NOT EXISTS "location_geog" geography(Point, 4326);
--> statement-breakpoint
ALTER TABLE "rides" ADD COLUMN IF NOT EXISTS "origin_geog" geography(Point, 4326);
--> statement-breakpoint
ALTER TABLE "rides" ADD COLUMN IF NOT EXISTS "dest_geog" geography(Point, 4326);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "campuses_center_geog_gist" ON "campuses" USING GIST ("center_geog");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "places_location_geog_gist" ON "places" USING GIST ("location_geog");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rides_origin_geog_gist" ON "rides" USING GIST ("origin_geog");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rides_dest_geog_gist" ON "rides" USING GIST ("dest_geog");
--> statement-breakpoint
UPDATE "rides"
SET "departure_at" = (
  ("date" || ' ' || LPAD(split_part("time", ':', 1), 2, '0') || ':' || LPAD(split_part("time", ':', 2), 2, '0') || ':00')::timestamp
  AT TIME ZONE COALESCE(NULLIF("timezone", ''), 'Asia/Kolkata')
)
WHERE "departure_at" IS NULL
  AND "date" ~ '^\d{4}-\d{2}-\d{2}$'
  AND "time" ~ '^\d{1,2}:\d{2}';
--> statement-breakpoint
UPDATE "rides"
SET "origin_geog" = ST_SetSRID(ST_MakePoint("origin_lng", "origin_lat"), 4326)::geography
WHERE "origin_geog" IS NULL AND "origin_lat" IS NOT NULL AND "origin_lng" IS NOT NULL;
--> statement-breakpoint
UPDATE "rides"
SET "dest_geog" = ST_SetSRID(ST_MakePoint("dest_lng", "dest_lat"), 4326)::geography
WHERE "dest_geog" IS NULL AND "dest_lat" IS NOT NULL AND "dest_lng" IS NOT NULL;
--> statement-breakpoint
INSERT INTO "campuses" ("code", "name", "city", "timezone", "center_lat", "center_lng", "center_geog")
VALUES (
  'CAMPUS_DEFAULT',
  'Main University Campus',
  'Chandigarh',
  'Asia/Kolkata',
  30.7550,
  76.7650,
  ST_SetSRID(ST_MakePoint(76.7650, 30.7550), 4326)::geography
)
ON CONFLICT ("code") DO NOTHING;
