ALTER TABLE "Campaign" ADD COLUMN "musicEndsAt" TIMESTAMP(3);
ALTER TABLE "CampaignAmbientVoice" ADD COLUMN "endsAt" TIMESTAMP(3);
CREATE INDEX "Campaign_musicEndsAt_idx" ON "Campaign"("musicEndsAt");
CREATE INDEX "CampaignAmbientVoice_endsAt_idx" ON "CampaignAmbientVoice"("endsAt");

-- Old rows lack trusted file durations. Give already-running one-shots a finite window.
UPDATE "CampaignAmbientVoice" SET "endsAt" = "startedAt" + interval '6 hours' - "positionMs" * interval '1 millisecond'
WHERE NOT "loop" AND "startedAt" IS NOT NULL;
UPDATE "Campaign" SET "musicEndsAt" = CASE
  WHEN ("vibeSettings" #>> '{atmosphereAudio,startedAt}') ~ '^[0-9]{1,13}$'
    THEN to_timestamp(("vibeSettings" #>> '{atmosphereAudio,startedAt}')::double precision / 1000) AT TIME ZONE 'UTC'
  ELSE CURRENT_TIMESTAMP AT TIME ZONE 'UTC' END + interval '6 hours'
WHERE "vibeSettings" #> '{atmosphereAudio,loop}' = 'false'::jsonb
  AND ("vibeSettings" #> '{atmosphereAudio,paused}') IS DISTINCT FROM 'true'::jsonb
  AND "vibeSettings" #>> '{atmosphereAudio,assetId}' IS NOT NULL;
