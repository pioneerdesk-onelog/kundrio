
-- CreateTable
CREATE TABLE "SecuritySource" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sha256" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "prefixes" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "SecuritySource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GeoIpRange" (
    "id" BIGSERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "start" INET NOT NULL,
    "end" INET NOT NULL,
    "country" TEXT,
    "asn" INTEGER,
    "org" TEXT,

    CONSTRAINT "GeoIpRange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecurityHit" (
    "id" BIGSERIAL NOT NULL,
    "ts" TIMESTAMP(3) NOT NULL,
    "workspaceId" TEXT,
    "host" TEXT,
    "path" TEXT NOT NULL,
    "method" TEXT,
    "status" INTEGER,
    "ua" TEXT,
    "ip" INET NOT NULL,
    "claimedBot" TEXT,
    "verdict" TEXT NOT NULL,
    "probe" BOOLEAN NOT NULL,
    "sourceId" TEXT,
    "country" TEXT,
    "asn" INTEGER,
    "asOrg" TEXT,
    "lineHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityHit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecurityDaily" (
    "id" BIGSERIAL NOT NULL,
    "date" DATE NOT NULL,
    "workspaceId" TEXT NOT NULL DEFAULT '',
    "claimedBot" TEXT NOT NULL DEFAULT '',
    "verdict" TEXT NOT NULL,
    "probe" BOOLEAN NOT NULL,
    "country" TEXT NOT NULL DEFAULT '',
    "asn" INTEGER NOT NULL DEFAULT 0,
    "asOrg" TEXT NOT NULL DEFAULT '',
    "n" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SecurityDaily_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SecuritySource_kind_source_active_idx" ON "SecuritySource"("kind", "source", "active");

-- CreateIndex
CREATE INDEX "GeoIpRange_kind_start_idx" ON "GeoIpRange"("kind", "start");

-- CreateIndex
CREATE UNIQUE INDEX "SecurityHit_lineHash_key" ON "SecurityHit"("lineHash");

-- CreateIndex
CREATE INDEX "SecurityHit_ts_idx" ON "SecurityHit"("ts");

-- CreateIndex
CREATE INDEX "SecurityHit_workspaceId_ts_idx" ON "SecurityHit"("workspaceId", "ts");

-- CreateIndex
CREATE INDEX "SecurityDaily_date_idx" ON "SecurityDaily"("date");

-- CreateIndex
CREATE UNIQUE INDEX "SecurityDaily_date_workspaceId_claimedBot_verdict_probe_cou_key" ON "SecurityDaily"("date", "workspaceId", "claimedBot", "verdict", "probe", "country", "asn");
