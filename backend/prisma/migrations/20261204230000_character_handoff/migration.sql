CREATE TABLE "CharacterHandoff" (
  "id" TEXT NOT NULL PRIMARY KEY, "characterId" TEXT NOT NULL UNIQUE REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "campaignId" TEXT NOT NULL, "offeredBy" TEXT NOT NULL, "fromUserId" TEXT NOT NULL, "toUserId" TEXT NOT NULL,
  "sheetVersion" TIMESTAMP(3) NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "CharacterHandoff_campaignId_toUserId_idx" ON "CharacterHandoff"("campaignId","toUserId");
