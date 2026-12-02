-- DropIndex

-- CreateTable
CREATE TABLE "KeywordWatch" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KeywordWatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KeywordStat" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "keywordId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "searchVolume" INTEGER,
    "cpcCents" INTEGER,
    "competition" TEXT,
    "rank" INTEGER,
    "rankUrl" TEXT,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KeywordStat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KeywordWatch_workspaceId_keyword_key" ON "KeywordWatch"("workspaceId", "keyword");

-- CreateIndex
CREATE INDEX "KeywordStat_workspaceId_date_idx" ON "KeywordStat"("workspaceId", "date");

-- CreateIndex
CREATE INDEX "KeywordStat_keywordId_kind_date_idx" ON "KeywordStat"("keywordId", "kind", "date");

-- AddForeignKey
ALTER TABLE "KeywordWatch" ADD CONSTRAINT "KeywordWatch_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KeywordStat" ADD CONSTRAINT "KeywordStat_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "KeywordWatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
