-- DropIndex

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "attachmentIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
