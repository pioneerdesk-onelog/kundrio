-- DropIndex

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "smimeEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "SmimeIdentity" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "certPem" TEXT NOT NULL,
    "chainPem" TEXT NOT NULL DEFAULT '',
    "keyEnv" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "notAfter" TIMESTAMP(3) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmimeIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SmimeIdentity_workspaceId_email_key" ON "SmimeIdentity"("workspaceId", "email");

-- AddForeignKey
ALTER TABLE "SmimeIdentity" ADD CONSTRAINT "SmimeIdentity_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
