-- Suivi de résultats (déclaratif, privé) : où en est le jeune pour une annonce.
-- Additive : aucune donnée existante n'est modifiée.

-- CreateTable
CREATE TABLE "opportunity_outcomes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "clubHelped" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "opportunity_outcomes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "opportunity_outcomes_opportunityId_idx" ON "opportunity_outcomes"("opportunityId");

-- CreateIndex
CREATE INDEX "opportunity_outcomes_status_idx" ON "opportunity_outcomes"("status");

-- CreateIndex
CREATE UNIQUE INDEX "opportunity_outcomes_userId_opportunityId_key" ON "opportunity_outcomes"("userId", "opportunityId");

-- AddForeignKey
ALTER TABLE "opportunity_outcomes" ADD CONSTRAINT "opportunity_outcomes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opportunity_outcomes" ADD CONSTRAINT "opportunity_outcomes_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "opportunities"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Sécurité par défaut : RLS actif, sans politique
ALTER TABLE "opportunity_outcomes" ENABLE ROW LEVEL SECURITY;
