CREATE TABLE "TreasureParcel" (
  "id" TEXT PRIMARY KEY,
  "campaignId" TEXT NOT NULL REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "locationId" TEXT REFERENCES "MapLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "encounterId" TEXT REFERENCES "EncounterGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "contents" JSONB NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX "TreasureParcel_campaignId_idx" ON "TreasureParcel"("campaignId");
