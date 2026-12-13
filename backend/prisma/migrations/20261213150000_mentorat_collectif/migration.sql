-- Mentorat collectif : groupes, demandes d'adhésion et séances (réunions en visio).
-- Additive : aucune donnée existante n'est modifiée.

-- CreateTable
CREATE TABLE "mentor_groups" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "domain" TEXT,
    "mentorId" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL DEFAULT 10,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mentor_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mentor_group_members" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "message" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mentor_group_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mentor_group_sessions" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "topic" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mentor_group_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mentor_groups_status_idx" ON "mentor_groups"("status");

-- CreateIndex
CREATE INDEX "mentor_groups_mentorId_idx" ON "mentor_groups"("mentorId");

-- CreateIndex
CREATE INDEX "mentor_group_members_userId_idx" ON "mentor_group_members"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "mentor_group_members_groupId_userId_key" ON "mentor_group_members"("groupId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "mentor_group_sessions_meetingId_key" ON "mentor_group_sessions"("meetingId");

-- CreateIndex
CREATE INDEX "mentor_group_sessions_groupId_idx" ON "mentor_group_sessions"("groupId");

-- AddForeignKey
ALTER TABLE "mentor_groups" ADD CONSTRAINT "mentor_groups_mentorId_fkey" FOREIGN KEY ("mentorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_groups" ADD CONSTRAINT "mentor_groups_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_group_members" ADD CONSTRAINT "mentor_group_members_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "mentor_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_group_members" ADD CONSTRAINT "mentor_group_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_group_sessions" ADD CONSTRAINT "mentor_group_sessions_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "mentor_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_group_sessions" ADD CONSTRAINT "mentor_group_sessions_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Sécurité par défaut : RLS actif, sans politique (le backend, propriétaire, n'est pas affecté)
ALTER TABLE "mentor_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mentor_group_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mentor_group_sessions" ENABLE ROW LEVEL SECURITY;
