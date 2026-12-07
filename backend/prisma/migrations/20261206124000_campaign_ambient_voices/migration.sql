CREATE TABLE "CampaignAmbientVoice" (
  "campaignId" TEXT NOT NULL REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "slot" INTEGER NOT NULL CHECK ("slot" BETWEEN 1 AND 4),
  "assetId" TEXT NOT NULL REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "revision" TEXT NOT NULL,
  "grant" TEXT NOT NULL,
  "volume" DOUBLE PRECISION NOT NULL CHECK ("volume" BETWEEN 0 AND 1),
  "loop" BOOLEAN NOT NULL,
  "fadeMs" INTEGER NOT NULL CHECK ("fadeMs" BETWEEN 0 AND 5000),
  "positionMs" DOUBLE PRECISION NOT NULL CHECK ("positionMs" >= 0),
  "startedAt" TIMESTAMP(3),
  PRIMARY KEY ("campaignId", "slot")
);
CREATE INDEX "CampaignAmbientVoice_assetId_idx" ON "CampaignAmbientVoice"("assetId");
