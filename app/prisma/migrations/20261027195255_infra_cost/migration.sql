-- DropIndex

-- CreateTable
CREATE TABLE "InfraCost" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "cloudProjectId" TEXT,
    "project" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "service" TEXT NOT NULL DEFAULT '',
    "month" DATE NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'ist',
    "source" TEXT NOT NULL,
    "sourceRef" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InfraCost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InfraCost_month_idx" ON "InfraCost"("month");

-- CreateIndex
CREATE INDEX "InfraCost_workspaceId_idx" ON "InfraCost"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "InfraCost_agencyId_provider_project_service_month_kind_key" ON "InfraCost"("agencyId", "provider", "project", "service", "month", "kind");

-- AddForeignKey
ALTER TABLE "InfraCost" ADD CONSTRAINT "InfraCost_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InfraCost" ADD CONSTRAINT "InfraCost_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InfraCost" ADD CONSTRAINT "InfraCost_cloudProjectId_fkey" FOREIGN KEY ("cloudProjectId") REFERENCES "CloudProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;
