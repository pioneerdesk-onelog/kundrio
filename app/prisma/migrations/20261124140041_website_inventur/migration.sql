-- CreateTable
CREATE TABLE "WebsitePage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'sonstiges',
    "summary" TEXT NOT NULL DEFAULT '',
    "facts" JSONB,
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "error" TEXT,
    "sourceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebsitePage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WebsitePage_workspaceId_status_idx" ON "WebsitePage"("workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "WebsitePage_workspaceId_url_key" ON "WebsitePage"("workspaceId", "url");

-- AddForeignKey
ALTER TABLE "WebsitePage" ADD CONSTRAINT "WebsitePage_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
