-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "bounceReason" TEXT,
ADD COLUMN     "bouncedAt" TIMESTAMP(3),
ADD COLUMN     "mdnRequested" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "openAuto" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "openCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "openTracked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "openedAt" TIMESTAMP(3),
ADD COLUMN     "readAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "inboxOpenTracking" BOOLEAN NOT NULL DEFAULT false;
