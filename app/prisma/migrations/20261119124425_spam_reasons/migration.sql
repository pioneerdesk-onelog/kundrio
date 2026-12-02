-- DropIndex

-- CreateTable
CREATE TABLE "SpamReason" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'vorgeschlagen',
    "workspaceId" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpamReason_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpamReport" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reasonId" TEXT,
    "senderHash" TEXT NOT NULL,
    "note" TEXT,
    "reportedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SpamReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SpamReason_agencyId_status_idx" ON "SpamReason"("agencyId", "status");

-- CreateIndex
CREATE INDEX "SpamReport_senderHash_idx" ON "SpamReport"("senderHash");

-- CreateIndex
CREATE INDEX "SpamReport_workspaceId_createdAt_idx" ON "SpamReport"("workspaceId", "createdAt");

-- AddForeignKey
ALTER TABLE "SpamReason" ADD CONSTRAINT "SpamReason_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpamReason" ADD CONSTRAINT "SpamReason_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpamReport" ADD CONSTRAINT "SpamReport_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpamReport" ADD CONSTRAINT "SpamReport_reasonId_fkey" FOREIGN KEY ("reasonId") REFERENCES "SpamReason"("id") ON DELETE SET NULL ON UPDATE CASCADE;
