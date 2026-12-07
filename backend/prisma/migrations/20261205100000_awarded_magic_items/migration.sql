CREATE TABLE "AwardedMagicItem" (
  "itemId" TEXT PRIMARY KEY,
  "campaignId" TEXT NOT NULL REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "characterId" TEXT NOT NULL REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "publicName" TEXT NOT NULL,
  "identifiedName" TEXT NOT NULL,
  "properties" TEXT NOT NULL,
  "identified" BOOLEAN NOT NULL DEFAULT FALSE,
  "maxCharges" INTEGER,
  "remaining" INTEGER,
  "recharge" TEXT NOT NULL,
  "requiresEquipped" BOOLEAN NOT NULL,
  "consumable" BOOLEAN NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0,
  CHECK (("remaining" IS NULL AND "maxCharges" IS NULL)
    OR ("remaining" IS NOT NULL AND "maxCharges" IS NOT NULL
        AND "maxCharges" BETWEEN 1 AND 999 AND "remaining" BETWEEN 0 AND "maxCharges"))
);
CREATE INDEX "AwardedMagicItem_campaignId_characterId_idx" ON "AwardedMagicItem" ("campaignId","characterId");
