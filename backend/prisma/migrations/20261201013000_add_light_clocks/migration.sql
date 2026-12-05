CREATE TABLE "LightClock" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "deadline" TIMESTAMP(3),
    "remainingMs" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "LightClock_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LightClock_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "LightClock_deadline_idx" ON "LightClock"("deadline");
CREATE INDEX "LightClock_campaignId_idx" ON "LightClock"("campaignId");

CREATE TABLE "LightCreation" (
    "campaignId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    CONSTRAINT "LightCreation_pkey" PRIMARY KEY ("campaignId", "sourceId"),
    CONSTRAINT "LightCreation_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
