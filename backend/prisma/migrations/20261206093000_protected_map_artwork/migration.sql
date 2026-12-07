ALTER TABLE "Map" ADD COLUMN "protectedArtwork" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Map" SET "protectedArtwork" = true WHERE id IN (SELECT "mapId" FROM "MapIlluminationPlan" WHERE "includePersonalViews");
CREATE INDEX "Map_protected_artwork_idx" ON "Map" ("campaignId") WHERE "protectedArtwork";
