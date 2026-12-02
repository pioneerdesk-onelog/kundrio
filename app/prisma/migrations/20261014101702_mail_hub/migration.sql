-- DropIndex

-- AlterTable
ALTER TABLE "EmailMessage" ADD COLUMN     "category" TEXT,
ADD COLUMN     "delivery" TEXT,
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "stream" TEXT NOT NULL DEFAULT 'transactional';

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "mailLimitDay" INTEGER,
ADD COLUMN     "mailLimitHour" INTEGER,
ADD COLUMN     "mailLimitRecipientDay" INTEGER,
ADD COLUMN     "mailLiveAllowlist" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "mailMarketingFromEmail" TEXT,
ADD COLUMN     "mailMode" TEXT NOT NULL DEFAULT 'capture',
ADD COLUMN     "mailSenderDomains" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "EmailMessage_workspaceId_delivery_sentAt_idx" ON "EmailMessage"("workspaceId", "delivery", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmailMessage_workspaceId_idempotencyKey_key" ON "EmailMessage"("workspaceId", "idempotencyKey");
