-- Annuaire des mentors : un mentor peut refuser d'y apparaître (migration additive : une colonne nullable).
-- Tant que ce refus est enregistré, plus aucune invitation ne lui est envoyée.
ALTER TABLE "mentor_profiles" ADD COLUMN "directoryDeclinedAt" TIMESTAMP(3);
