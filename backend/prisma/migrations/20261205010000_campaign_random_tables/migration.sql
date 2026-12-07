CREATE TABLE "CampaignRandomTables" (
  "campaignId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "document" JSONB NOT NULL,
  CONSTRAINT "CampaignRandomTables_pkey" PRIMARY KEY ("campaignId"),
  CONSTRAINT "CampaignRandomTables_campaignId_fkey" FOREIGN KEY ("campaignId")
    REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
