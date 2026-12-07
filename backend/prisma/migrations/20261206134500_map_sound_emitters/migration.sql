CREATE TABLE "MapSoundEmitter" (
  "mapId" TEXT NOT NULL REFERENCES "Map"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "sourceKey" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "assetId" TEXT NOT NULL REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "column" INTEGER NOT NULL CHECK ("column" > 0),
  "row" INTEGER NOT NULL CHECK ("row" > 0),
  "radiusFeet" DOUBLE PRECISION NOT NULL CHECK ("radiusFeet" > 0 AND "radiusFeet" <= 10000),
  "spirit" BOOLEAN NOT NULL,
  "dampenWalls" BOOLEAN NOT NULL,
  "volume" DOUBLE PRECISION NOT NULL CHECK ("volume" BETWEEN 0 AND 1),
  "loop" BOOLEAN NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "windowSeconds" INTEGER NOT NULL CHECK ("windowSeconds" BETWEEN 1 AND 600),
  "startedAt" TIMESTAMP(3),
  "revision" TEXT NOT NULL,
  "grant" TEXT NOT NULL UNIQUE,
  PRIMARY KEY ("mapId", "sourceKey")
);
CREATE INDEX "MapSoundEmitter_assetId_idx" ON "MapSoundEmitter"("assetId");
