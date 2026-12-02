-- DropIndex

-- CreateTable
CREATE TABLE "GeoQuestion" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GeoQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GeoCheck" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "mentioned" BOOLEAN NOT NULL DEFAULT false,
    "cited" BOOLEAN NOT NULL DEFAULT false,
    "sourceRank" INTEGER,
    "sources" JSONB NOT NULL DEFAULT '[]',
    "competitors" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "excerpt" TEXT NOT NULL DEFAULT '',
    "costCents" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "GeoCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GeoQuestion_workspaceId_active_idx" ON "GeoQuestion"("workspaceId", "active");

-- CreateIndex
CREATE INDEX "GeoCheck_workspaceId_runAt_idx" ON "GeoCheck"("workspaceId", "runAt");

-- AddForeignKey
ALTER TABLE "GeoQuestion" ADD CONSTRAINT "GeoQuestion_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeoCheck" ADD CONSTRAINT "GeoCheck_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "GeoQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
