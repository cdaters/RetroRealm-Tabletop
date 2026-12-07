ALTER TABLE "AwardedMagicItem"
  ALTER COLUMN "characterId" DROP NOT NULL,
  ADD COLUMN "locationId" TEXT REFERENCES "MapLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD COLUMN "droppedInventory" JSONB,
  ADD CONSTRAINT "AwardedMagicItem_placement" CHECK (
    ("characterId" IS NOT NULL AND "locationId" IS NULL AND "droppedInventory" IS NULL)
    OR ("characterId" IS NULL AND "droppedInventory" IS NOT NULL AND jsonb_typeof("droppedInventory") = 'object')
  );
CREATE INDEX "AwardedMagicItem_campaignId_locationId_idx" ON "AwardedMagicItem" ("campaignId", "locationId");
