CREATE TABLE "EncounterGroup" (
  "id" TEXT PRIMARY KEY,
  "campaignId" TEXT NOT NULL REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "members" JSONB NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX "EncounterGroup_campaignId_idx" ON "EncounterGroup"("campaignId");
CREATE TABLE "EncounterPlacement" (
  "mapId" TEXT NOT NULL REFERENCES "Map"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "requestId" TEXT NOT NULL,
  "digest" TEXT NOT NULL,
  "tokenIds" JSONB NOT NULL,
  PRIMARY KEY ("mapId", "requestId")
);
ALTER TABLE "MapLocation" ADD COLUMN "encounterGroupId" TEXT REFERENCES "EncounterGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;
