-- Interrupteur d'inscription par formation (ouvert par défaut : aucun changement pour l'existant)
ALTER TABLE "formations" ADD COLUMN IF NOT EXISTS "registrationOpen" BOOLEAN NOT NULL DEFAULT true;
