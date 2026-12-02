-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "createdVia" TEXT NOT NULL DEFAULT 'seed',
ADD COLUMN     "mailApprovedAt" TIMESTAMP(3),
ADD COLUMN     "mailApprovedBy" TEXT;

-- CreateTable
CREATE TABLE "Signup" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "workspaceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Signup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Signup_tokenHash_key" ON "Signup"("tokenHash");

-- CreateIndex
CREATE INDEX "Signup_email_createdAt_idx" ON "Signup"("email", "createdAt");

-- CreateIndex
CREATE INDEX "Signup_expiresAt_idx" ON "Signup"("expiresAt");
