-- DropIndex

-- CreateTable
CREATE TABLE "CostMeasure" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "project" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "owner" TEXT,
    "expectedCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'geplant',
    "implementedAt" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostMeasure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CostMeasure_agencyId_project_title_key" ON "CostMeasure"("agencyId", "project", "title");

-- AddForeignKey
ALTER TABLE "CostMeasure" ADD CONSTRAINT "CostMeasure_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
