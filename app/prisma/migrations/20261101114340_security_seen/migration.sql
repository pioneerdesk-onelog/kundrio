
-- CreateTable
CREATE TABLE "SecuritySeen" (
    "lineHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecuritySeen_pkey" PRIMARY KEY ("lineHash")
);

-- CreateIndex
CREATE INDEX "SecuritySeen_createdAt_idx" ON "SecuritySeen"("createdAt");
