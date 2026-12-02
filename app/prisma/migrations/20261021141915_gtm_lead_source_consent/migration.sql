-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "consentKind" TEXT,
ADD COLUMN     "leadSource" TEXT;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "leadSourceRequired" BOOLEAN NOT NULL DEFAULT false;
