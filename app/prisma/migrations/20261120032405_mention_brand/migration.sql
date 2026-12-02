
-- AlterTable
ALTER TABLE "Mention" ADD COLUMN     "category" TEXT,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "groupKey" TEXT,
ADD COLUMN     "manual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "subjectName" TEXT;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "brandTerms" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "mentionFeeds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "Mention_workspaceId_subjectName_idx" ON "Mention"("workspaceId", "subjectName");
