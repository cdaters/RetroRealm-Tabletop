CREATE TABLE "TabletopDisplay" (
    "campaignId" TEXT PRIMARY KEY REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "keyHash" TEXT NOT NULL,
    "camera" JSONB
);
