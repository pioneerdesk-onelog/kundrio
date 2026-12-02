-- CreateTable
CREATE TABLE "ReelProject" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "idea" TEXT NOT NULL DEFAULT '',
    "audience" TEXT NOT NULL DEFAULT '',
    "targetSec" INTEGER NOT NULL,
    "platforms" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "languages" TEXT[] DEFAULT ARRAY['de']::TEXT[],
    "mediaIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "musicTrackId" TEXT,
    "voice" BOOLEAN NOT NULL DEFAULT false,
    "questions" JSONB,
    "storyboard" JSONB,
    "factIssues" JSONB,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "storyboardApprovedBy" TEXT,
    "storyboardApprovedAt" TIMESTAMP(3),
    "previewApprovedBy" TEXT,
    "previewApprovedAt" TIMESTAMP(3),
    "socialPostId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReelProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReelRender" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "cut" JSONB,
    "fileId" TEXT,
    "srtFileId" TEXT,
    "durationMs" INTEGER,
    "renderMs" INTEGER,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReelRender_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MusicTrack" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "title" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "durationSec" DOUBLE PRECISION NOT NULL,
    "sha256" TEXT NOT NULL,
    "moods" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "themes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "instruments" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tempoBpm" INTEGER,
    "license" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "licenseProofUrl" TEXT,
    "licenseNote" TEXT,
    "contentIdRisk" TEXT NOT NULL DEFAULT 'niedrig',
    "lufs" DOUBLE PRECISION,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MusicTrack_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReelProject_workspaceId_status_idx" ON "ReelProject"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "ReelRender_status_createdAt_idx" ON "ReelRender"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ReelRender_projectId_idx" ON "ReelRender"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "MusicTrack_storageKey_key" ON "MusicTrack"("storageKey");

-- CreateIndex
CREATE INDEX "MusicTrack_workspaceId_active_idx" ON "MusicTrack"("workspaceId", "active");

-- AddForeignKey
ALTER TABLE "ReelProject" ADD CONSTRAINT "ReelProject_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReelRender" ADD CONSTRAINT "ReelRender_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ReelProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReelRender" ADD CONSTRAINT "ReelRender_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MusicTrack" ADD CONSTRAINT "MusicTrack_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
