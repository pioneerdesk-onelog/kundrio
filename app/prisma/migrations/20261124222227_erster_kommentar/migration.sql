-- DropIndex

-- AlterTable
ALTER TABLE "SocialPost" ADD COLUMN     "firstComment" TEXT;

-- AlterTable
ALTER TABLE "SocialPostTarget" ADD COLUMN     "commentError" TEXT,
ADD COLUMN     "commentId" TEXT;
