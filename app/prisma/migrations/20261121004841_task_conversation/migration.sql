-- DropIndex

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "conversationId" TEXT;

-- CreateIndex
CREATE INDEX "Task_conversationId_doneAt_idx" ON "Task"("conversationId", "doneAt");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
