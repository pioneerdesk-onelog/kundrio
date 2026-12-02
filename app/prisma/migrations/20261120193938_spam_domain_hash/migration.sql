-- DropIndex

-- AlterTable
ALTER TABLE "SpamReport" ADD COLUMN     "domainHash" TEXT;

-- CreateIndex
CREATE INDEX "SpamReport_workspaceId_domainHash_idx" ON "SpamReport"("workspaceId", "domainHash");
