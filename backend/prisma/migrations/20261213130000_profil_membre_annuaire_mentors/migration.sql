-- Situation du membre (facultatif) et consentement des mentors pour l'annuaire public.
-- Additive : aucune donnée existante n'est modifiée (tous les mentors restent non publics).

-- CreateEnum
CREATE TYPE "ProfileType" AS ENUM ('LYCEEN', 'ETUDIANT', 'DIPLOME', 'EMPLOI', 'ENTREPRENEUR', 'AUTRE');

-- AlterTable
ALTER TABLE "users" ADD COLUMN "profileType" "ProfileType";
ALTER TABLE "mentor_profiles" ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "mentor_profiles_isPublic_idx" ON "mentor_profiles"("isPublic");
