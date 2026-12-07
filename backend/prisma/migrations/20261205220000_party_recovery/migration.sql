CREATE TABLE "PartyRecovery" (
    "id" TEXT PRIMARY KEY,
    "campaignId" TEXT NOT NULL REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "name" TEXT NOT NULL,
    "ownerSlot" INTEGER NOT NULL,
    "pending" JSONB,
    "decision" JSONB
);
CREATE INDEX "PartyRecovery_campaignId_idx" ON "PartyRecovery"("campaignId");
