-- DropIndex

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "trackOpens" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "EmailMessage" ADD COLUMN     "openAuto" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "openCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "openTracked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "openedAt" TIMESTAMP(3);
