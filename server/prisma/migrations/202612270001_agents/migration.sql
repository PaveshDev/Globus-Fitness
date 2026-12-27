-- CreateEnum
CREATE TYPE "MemberPhase" AS ENUM ('REGISTERED_UNPAID', 'ADMISSION_PENDING_VERIFICATION', 'ADMISSION_APPROVED', 'PLAN_SELECTED_PENDING_PAYMENT', 'ACTIVE_MEMBER', 'PLAN_PAYMENT_OVERDUE', 'SUSPICIOUS_REVIEW');

-- CreateTable
CREATE TABLE "AgentMembership" (
    "userId" UUID NOT NULL,
    "sandbox" BOOLEAN NOT NULL,
    "phase" "MemberPhase" NOT NULL DEFAULT 'REGISTERED_UNPAID',
    "optedAt" TIMESTAMP(3),
    "stoppedAt" TIMESTAMP(3),
    "inboundAt" TIMESTAMP(3),
    "selected" TEXT,
    "selectedAt" TIMESTAMP(3),
    "currentPlan" TEXT,
    "start" TIMESTAMP(3),
    "expiry" TIMESTAMP(3),
    "proofAt" TIMESTAMP(3),
    "registeredHere" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AgentMembership_pkey" PRIMARY KEY ("userId","sandbox")
);

-- CreateTable
CREATE TABLE "Receipt" (
    "paymentId" UUID NOT NULL,
    "bytes" BYTEA,
    "mime" TEXT,
    "digest" TEXT,
    "reference" TEXT,
    "verifiedRef" TEXT,
    "extraction" JSONB,
    "warnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reviewedAt" TIMESTAMP(3),
    "reviewer" UUID,

    CONSTRAINT "Receipt_pkey" PRIMARY KEY ("paymentId")
);

-- CreateTable
CREATE TABLE "AgentJob" (
    "key" TEXT NOT NULL,
    "sandbox" BOOLEAN NOT NULL,
    "agent" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "userId" UUID,
    "payload" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "due" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated" TIMESTAMP(3) NOT NULL,
    "remote" TEXT,
    "delivery" TEXT,

    CONSTRAINT "AgentJob_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AgentControl" (
    "agent" INTEGER NOT NULL,
    "heartbeat" TIMESTAMP(3),
    "paused" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AgentControl_pkey" PRIMARY KEY ("agent")
);

-- CreateTable
CREATE TABLE "AgentEvent" (
    "id" UUID NOT NULL,
    "agent" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "subject" TEXT,
    "actor" TEXT,
    "created" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "model" TEXT,
    "tokens" INTEGER NOT NULL DEFAULT 0,
    "reserved" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AgentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentMembership_sandbox_phase_selectedAt_idx" ON "AgentMembership"("sandbox", "phase", "selectedAt");

-- CreateIndex
CREATE INDEX "AgentMembership_sandbox_expiry_idx" ON "AgentMembership"("sandbox", "expiry");

-- CreateIndex
CREATE UNIQUE INDEX "Receipt_digest_key" ON "Receipt"("digest");

-- CreateIndex
CREATE UNIQUE INDEX "Receipt_verifiedRef_key" ON "Receipt"("verifiedRef");

-- CreateIndex
CREATE INDEX "Receipt_reference_idx" ON "Receipt"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "AgentJob_remote_key" ON "AgentJob"("remote");

-- CreateIndex
CREATE INDEX "AgentJob_sandbox_state_due_idx" ON "AgentJob"("sandbox", "state", "due");

-- CreateIndex
CREATE INDEX "AgentJob_userId_created_idx" ON "AgentJob"("userId", "created");

-- CreateIndex
CREATE INDEX "AgentEvent_agent_created_idx" ON "AgentEvent"("agent", "created");

-- CreateIndex
CREATE INDEX "AgentEvent_model_created_idx" ON "AgentEvent"("model", "created");

-- AddForeignKey
ALTER TABLE "AgentMembership" ADD CONSTRAINT "AgentMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receipt" ADD CONSTRAINT "Receipt_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
