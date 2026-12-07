CREATE TABLE "TreasureAward" (
  "campaignId" TEXT NOT NULL REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "requestId" TEXT NOT NULL,
  "digest" TEXT NOT NULL,
  "summary" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("campaignId", "requestId")
);
CREATE INDEX "TreasureAward_campaignId_createdAt_idx" ON "TreasureAward"("campaignId","createdAt");
