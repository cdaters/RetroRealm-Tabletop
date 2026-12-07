CREATE TABLE "MapSoundscape" (
  "mapId" TEXT NOT NULL REFERENCES "Map"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  "sceneKey" TEXT NOT NULL, "name" TEXT NOT NULL, "revision" TEXT NOT NULL,
  "mix" JSONB NOT NULL, PRIMARY KEY ("mapId", "sceneKey")
);
