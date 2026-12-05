ALTER TABLE "Campaign" ADD COLUMN "independentGearLights" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "GearLightItem" (
    "sourceId" TEXT PRIMARY KEY, "mapId" TEXT NOT NULL, "characterId" TEXT, "itemId" TEXT NOT NULL,
    "item" JSONB NOT NULL, "kind" TEXT NOT NULL,
    CONSTRAINT "GearLightItem_mapId_fkey" FOREIGN KEY ("mapId") REFERENCES "Map"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "GearLightItem_characterId_itemId_key" ON "GearLightItem"("characterId", "itemId");
CREATE INDEX "GearLightItem_mapId_idx" ON "GearLightItem"("mapId");
CREATE TABLE "GearLightReceipt" (
    "campaignId" TEXT NOT NULL, "commandId" TEXT NOT NULL, "actorId" TEXT NOT NULL, "command" JSONB NOT NULL,
    "sourceId" TEXT NOT NULL, PRIMARY KEY ("campaignId","commandId"),
    CONSTRAINT "GearLightReceipt_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
