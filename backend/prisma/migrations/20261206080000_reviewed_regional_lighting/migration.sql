ALTER TABLE "MapIlluminationPlan"
  ADD COLUMN "presentationVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "appliedRevision" INTEGER,
  ADD COLUMN "appliedRegions" JSONB NOT NULL DEFAULT '[]';
