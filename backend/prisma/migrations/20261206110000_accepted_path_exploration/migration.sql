ALTER TABLE "Map" ADD COLUMN "explorePaths" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "explorationVersions" JSONB NOT NULL DEFAULT '{}';

CREATE TABLE "PathExploration" (
  "mapId" TEXT NOT NULL REFERENCES "Map"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "audience" TEXT NOT NULL,
  "spirit" BOOLEAN NOT NULL,
  "membershipId" TEXT REFERENCES "CampaignMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "boundary" TEXT NOT NULL,
  "pixels" BYTEA NOT NULL,
  PRIMARY KEY ("mapId", "audience", "spirit")
);
CREATE INDEX "PathExploration_membershipId_idx" ON "PathExploration"("membershipId");
