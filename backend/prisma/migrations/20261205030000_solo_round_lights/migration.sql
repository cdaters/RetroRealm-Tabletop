ALTER TABLE "Campaign"
  ADD COLUMN "roundLights" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "lightRound" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lightEncounter" TEXT,
  ADD COLUMN "lightEncounterRound" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "LightClock"
  ADD COLUMN "remainingRounds" INTEGER,
  ADD COLUMN "roundPaused" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT "LightClock_round_unit_check" CHECK (
    ("remainingRounds" IS NULL AND NOT "roundPaused")
    OR ("remainingRounds" IS NOT NULL AND "remainingRounds" BETWEEN 0 AND 10 AND "deadline" IS NULL AND "remainingMs" = 0)
  );
