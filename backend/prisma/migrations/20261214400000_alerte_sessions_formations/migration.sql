-- Alerte « prochaine session » des formations (migration additive : une nouvelle table)

-- CreateTable
CREATE TABLE "formation_alerts" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "confirmSentAt" TIMESTAMP(3),
    "pendingNotify" BOOLEAN NOT NULL DEFAULT false,
    "notifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "formation_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "formation_alerts_email_key" ON "formation_alerts"("email");

-- CreateIndex
CREATE UNIQUE INDEX "formation_alerts_token_key" ON "formation_alerts"("token");

-- CreateIndex
CREATE INDEX "formation_alerts_pendingNotify_idx" ON "formation_alerts"("pendingNotify");

-- Sécurité par défaut : RLS actif, sans politique (le backend, propriétaire, n'est pas affecté)
ALTER TABLE "formation_alerts" ENABLE ROW LEVEL SECURITY;
