-- AlterTable
ALTER TABLE "Agency" ADD COLUMN     "createdVia" TEXT NOT NULL DEFAULT 'seed',
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'customer',
ADD COLUMN     "suspendedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "agencyId" TEXT,
ADD COLUMN     "operator" BOOLEAN NOT NULL DEFAULT false;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE SET NULL ON UPDATE CASCADE;
