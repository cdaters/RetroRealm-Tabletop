CREATE TABLE "SoloLuck" (
  "campaignId" TEXT PRIMARY KEY REFERENCES "Campaign"("id") ON DELETE CASCADE,
  "enabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "balance" INTEGER NOT NULL DEFAULT 0,
  "party" TEXT[] NOT NULL,
  "starts" TEXT[] NOT NULL,
  "latestRoll" TEXT,
  CHECK ("balance" >= 0 AND "balance" <= cardinality("party"))
);

CREATE TABLE "SoloLuckEvent" (
  "campaignId" TEXT NOT NULL REFERENCES "SoloLuck"("campaignId") ON DELETE CASCADE,
  "commandId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "input" JSONB NOT NULL,
  "detail" JSONB NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("campaignId", "commandId"),
  UNIQUE ("campaignId", "revision")
);
