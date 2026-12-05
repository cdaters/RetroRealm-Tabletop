CREATE TABLE "ShadowdarkLibrary" (
    "id" INTEGER PRIMARY KEY CHECK ("id" = 1),
    "revision" TEXT NOT NULL,
    "manifest" JSONB NOT NULL
);
