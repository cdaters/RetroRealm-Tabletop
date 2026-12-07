CREATE TABLE "MapCollectionOrigin" (
    "mapId" TEXT NOT NULL REFERENCES "Map"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "kind" TEXT NOT NULL,
    "localId" TEXT NOT NULL,
    "namespace" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    CONSTRAINT "MapCollectionOrigin_pkey" PRIMARY KEY ("mapId", "kind", "localId")
);

CREATE UNIQUE INDEX "MapCollectionOrigin_mapId_kind_namespace_sourceId_key"
ON "MapCollectionOrigin"("mapId", "kind", "namespace", "sourceId");
