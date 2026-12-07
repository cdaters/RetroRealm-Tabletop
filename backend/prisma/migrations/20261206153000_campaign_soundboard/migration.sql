CREATE TABLE "CampaignSoundCue" (
  "campaignId" TEXT NOT NULL REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "cueKey" TEXT NOT NULL,
  "assetId" TEXT NOT NULL REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL, "category" TEXT NOT NULL, "tags" TEXT[] NOT NULL DEFAULT '{}',
  "favorite" BOOLEAN NOT NULL DEFAULT false, "volume" DOUBLE PRECISION NOT NULL,
  "windowSeconds" INTEGER NOT NULL, "revision" TEXT NOT NULL,
  "grant" TEXT, "startedAt" TIMESTAMP(3), "endsAt" TIMESTAMP(3),
  PRIMARY KEY ("campaignId","cueKey")
);
CREATE INDEX "CampaignSoundCue_assetId_idx" ON "CampaignSoundCue"("assetId");
CREATE UNIQUE INDEX "CampaignSoundCue_grant_key" ON "CampaignSoundCue"("grant");
CREATE UNIQUE INDEX "CampaignSoundCue_one_active" ON "CampaignSoundCue"("campaignId") WHERE "startedAt" IS NOT NULL;
