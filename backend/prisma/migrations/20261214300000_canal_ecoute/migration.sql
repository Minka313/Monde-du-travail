-- Canal d'écoute : fils privés entre un membre et la Présidence (migration additive : deux nouvelles tables)

-- CreateTable
CREATE TABLE "listening_threads" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "listening_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listening_messages" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "fromStaff" BOOLEAN NOT NULL DEFAULT false,
    "body" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listening_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "listening_threads_userId_lastMessageAt_idx" ON "listening_threads"("userId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "listening_threads_status_lastMessageAt_idx" ON "listening_threads"("status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "listening_messages_threadId_createdAt_idx" ON "listening_messages"("threadId", "createdAt");

-- AddForeignKey
ALTER TABLE "listening_threads" ADD CONSTRAINT "listening_threads_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listening_messages" ADD CONSTRAINT "listening_messages_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "listening_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sécurité par défaut : RLS actif, sans politique (le backend, propriétaire, n'est pas affecté)
ALTER TABLE "listening_threads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "listening_messages" ENABLE ROW LEVEL SECURITY;
