ALTER TABLE "GearLightItem" ADD CONSTRAINT "GearLightItem_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE SET NULL ON UPDATE CASCADE;
