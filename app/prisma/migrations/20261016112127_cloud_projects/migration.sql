-- CreateTable
CREATE TABLE "CloudProject" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'stackit',
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "organization" TEXT,
    "purpose" TEXT,
    "responsible" TEXT,
    "region" TEXT,
    "status" TEXT NOT NULL DEFAULT 'aktiv',
    "resources" JSONB NOT NULL DEFAULT '[]',
    "costCents" INTEGER,
    "costSource" TEXT,
    "asOf" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CloudProject_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CloudProject_workspaceId_idx" ON "CloudProject"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "CloudProject_agencyId_provider_externalId_key" ON "CloudProject"("agencyId", "provider", "externalId");

-- AddForeignKey
ALTER TABLE "CloudProject" ADD CONSTRAINT "CloudProject_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CloudProject" ADD CONSTRAINT "CloudProject_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;
