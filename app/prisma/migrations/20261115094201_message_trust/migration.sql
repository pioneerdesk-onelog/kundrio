-- CreateTable
CREATE TABLE "MessageTrust" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "fromAddr" TEXT NOT NULL,
    "score" INTEGER,
    "level" TEXT NOT NULL DEFAULT 'pending',
    "signals" JSONB NOT NULL DEFAULT '[]',
    "headers" JSONB,
    "ai" JSONB,
    "model" TEXT,
    "pendingEvents" JSONB,
    "checkedAt" TIMESTAMP(3),
    "overriddenBy" TEXT,
    "overriddenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageTrust_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MessageTrust_messageId_key" ON "MessageTrust"("messageId");

-- CreateIndex
CREATE INDEX "MessageTrust_workspaceId_conversationId_idx" ON "MessageTrust"("workspaceId", "conversationId");

-- CreateIndex
CREATE INDEX "MessageTrust_workspaceId_fromAddr_idx" ON "MessageTrust"("workspaceId", "fromAddr");

-- AddForeignKey
ALTER TABLE "MessageTrust" ADD CONSTRAINT "MessageTrust_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageTrust" ADD CONSTRAINT "MessageTrust_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageTrust" ADD CONSTRAINT "MessageTrust_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
