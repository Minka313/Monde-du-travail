-- Suivi des mentorats par objectifs et étapes (migration additive : deux nouvelles tables)

-- CreateTable
CREATE TABLE "mentorship_goals" (
    "id" TEXT NOT NULL,
    "mentorshipId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "targetDate" TIMESTAMP(3),
    "position" INTEGER NOT NULL DEFAULT 0,
    "completedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mentorship_goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mentorship_steps" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "doneAt" TIMESTAMP(3),
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mentorship_steps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mentorship_goals_mentorshipId_position_idx" ON "mentorship_goals"("mentorshipId", "position");

-- CreateIndex
CREATE INDEX "mentorship_steps_goalId_position_idx" ON "mentorship_steps"("goalId", "position");

-- AddForeignKey
ALTER TABLE "mentorship_goals" ADD CONSTRAINT "mentorship_goals_mentorshipId_fkey" FOREIGN KEY ("mentorshipId") REFERENCES "mentorships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentorship_steps" ADD CONSTRAINT "mentorship_steps_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "mentorship_goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sécurité par défaut : RLS actif, sans politique (le backend, propriétaire, n'est pas affecté)
ALTER TABLE "mentorship_goals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mentorship_steps" ENABLE ROW LEVEL SECURITY;
