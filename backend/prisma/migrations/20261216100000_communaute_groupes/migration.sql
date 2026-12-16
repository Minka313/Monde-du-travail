-- Communauté : groupes et salon fusionnés (migration additive : colonnes avec valeurs par défaut, aucune suppression).
-- Les groupes privés existants deviennent des groupes « cachés » ; les annonces restent lisibles par tous les comptes connectés.
ALTER TABLE "chat_channels" ADD COLUMN "visibility" TEXT NOT NULL DEFAULT 'OPEN';
ALTER TABLE "chat_channels" ADD COLUMN "publicRead" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "chat_channels" ADD COLUMN "domain" TEXT;
ALTER TABLE "chat_channels" ADD COLUMN "capacity" INTEGER;
UPDATE "chat_channels" SET "visibility" = 'HIDDEN' WHERE "isPrivate" = true;
UPDATE "chat_channels" SET "publicRead" = true WHERE "slug" = 'annonces';

ALTER TABLE "chat_members" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'MEMBER';
ALTER TABLE "chat_members" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "chat_members" ADD COLUMN "message" TEXT;
ALTER TABLE "chat_members" ADD COLUMN "decidedAt" TIMESTAMP(3);
ALTER TABLE "chat_members" ADD COLUMN "grantedById" TEXT;
ALTER TABLE "chat_members" ADD COLUMN "grantedAt" TIMESTAMP(3);
CREATE INDEX "chat_members_channelId_status_idx" ON "chat_members"("channelId", "status");

ALTER TABLE "chat_messages" ADD COLUMN "postId" TEXT;
CREATE UNIQUE INDEX "chat_messages_postId_key" ON "chat_messages"("postId");
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_postId_fkey" FOREIGN KEY ("postId") REFERENCES "posts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "meetings" ADD COLUMN "channelId" TEXT;
CREATE INDEX "meetings_channelId_idx" ON "meetings"("channelId");
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "chat_channels"("id") ON DELETE SET NULL ON UPDATE CASCADE;
