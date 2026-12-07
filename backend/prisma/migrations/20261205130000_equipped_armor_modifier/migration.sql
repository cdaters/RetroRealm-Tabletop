ALTER TABLE "AwardedMagicItem"
  ADD COLUMN "armorModifier" INTEGER,
  ADD COLUMN "armorAfterIdentification" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "AwardedMagicItem_armorModifier_check"
    CHECK ("armorModifier" BETWEEN -3 AND 3 AND "armorModifier" <> 0);
