-- AlterTable
ALTER TABLE "ReelProject" ADD COLUMN     "aiError" TEXT,
ADD COLUMN     "basis" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "mediaVision" JSONB,
ADD COLUMN     "proposals" JSONB;
