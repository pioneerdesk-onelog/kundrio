-- DropIndex

-- CreateTable
CREATE TABLE "SearchSite" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "siteUrl" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "importedThrough" DATE,
    "lastImportAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchSite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchStat" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "query" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "position" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "SearchStat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SearchSite_workspaceId_siteUrl_key" ON "SearchSite"("workspaceId", "siteUrl");

-- CreateIndex
CREATE INDEX "SearchStat_workspaceId_date_idx" ON "SearchStat"("workspaceId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "SearchStat_siteId_date_query_page_key" ON "SearchStat"("siteId", "date", "query", "page");

-- AddForeignKey
ALTER TABLE "SearchSite" ADD CONSTRAINT "SearchSite_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchStat" ADD CONSTRAINT "SearchStat_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "SearchSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;
