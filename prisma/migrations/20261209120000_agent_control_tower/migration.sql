-- CreateTable
CREATE TABLE "agent_runs" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "agentName" TEXT NOT NULL,
    "agentVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "idempotencyKey" TEXT,
    "requestHash" TEXT NOT NULL,
    "input" TEXT NOT NULL,
    "seed" INTEGER NOT NULL DEFAULT 0,
    "budgetsJson" TEXT NOT NULL,
    "maxAttempts" INTEGER NOT NULL,
    "maxWallMs" INTEGER NOT NULL,
    "maxTokens" INTEGER NOT NULL,
    "maxCostMicroUsd" INTEGER NOT NULL,
    "maxToolCalls" INTEGER NOT NULL,
    "maxModelCalls" INTEGER NOT NULL,
    "maxOutputBytes" INTEGER NOT NULL,
    "usedAttempts" INTEGER NOT NULL DEFAULT 0,
    "usedTokens" INTEGER NOT NULL DEFAULT 0,
    "usedCostMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "usedToolCalls" INTEGER NOT NULL DEFAULT 0,
    "usedModelCalls" INTEGER NOT NULL DEFAULT 0,
    "usedOutputBytes" INTEGER NOT NULL DEFAULT 0,
    "eventSeq" INTEGER NOT NULL DEFAULT 0,
    "lastEventHash" TEXT NOT NULL DEFAULT '',
    "result" TEXT,
    "resultHash" TEXT,
    "decisionsHash" TEXT,
    "stopReason" TEXT,
    "errorMessage" TEXT,
    "leaseOwner" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "resumeCount" INTEGER NOT NULL DEFAULT 0,
    "killRequestedAt" TIMESTAMP(3),
    "evalRunId" TEXT,
    "evalCaseId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_run_events" (
    "runId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_run_events_pkey" PRIMARY KEY ("runId","seq")
);

-- CreateTable
CREATE TABLE "agent_tool_calls" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "callId" INTEGER NOT NULL,
    "tool" TEXT NOT NULL,
    "argsHash" TEXT NOT NULL,
    "resultRef" TEXT,
    "status" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_tool_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_artifacts" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_approvals" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "callId" INTEGER NOT NULL,
    "tool" TEXT NOT NULL,
    "argsHash" TEXT NOT NULL,
    "args" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,

    CONSTRAINT "agent_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eval_suites" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "agentName" TEXT NOT NULL,
    "budgetsJson" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "eval_suites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eval_cases" (
    "id" TEXT NOT NULL,
    "suiteId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "input" TEXT NOT NULL,
    "expected" TEXT NOT NULL,
    "scorer" TEXT NOT NULL,
    "seed" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "eval_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eval_runs" (
    "id" TEXT NOT NULL,
    "suiteId" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "agentVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "casesHash" TEXT NOT NULL,
    "score" DOUBLE PRECISION,
    "details" TEXT NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "eval_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_runs_status_createdAt_idx" ON "agent_runs"("status", "createdAt");

-- CreateIndex
CREATE INDEX "agent_runs_ownerUserId_createdAt_idx" ON "agent_runs"("ownerUserId", "createdAt");

-- CreateIndex
CREATE INDEX "agent_runs_evalRunId_idx" ON "agent_runs"("evalRunId");

-- CreateIndex
CREATE UNIQUE INDEX "agent_runs_ownerUserId_idempotencyKey_key" ON "agent_runs"("ownerUserId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "agent_tool_calls_runId_idx" ON "agent_tool_calls"("runId");

-- CreateIndex
CREATE INDEX "agent_artifacts_runId_idx" ON "agent_artifacts"("runId");

-- CreateIndex
CREATE INDEX "agent_approvals_status_idx" ON "agent_approvals"("status");

-- CreateIndex
CREATE UNIQUE INDEX "agent_approvals_runId_callId_key" ON "agent_approvals"("runId", "callId");

-- CreateIndex
CREATE UNIQUE INDEX "eval_suites_ownerUserId_name_key" ON "eval_suites"("ownerUserId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "eval_cases_suiteId_position_key" ON "eval_cases"("suiteId", "position");

-- CreateIndex
CREATE INDEX "eval_runs_suiteId_createdAt_idx" ON "eval_runs"("suiteId", "createdAt");

-- AddForeignKey
ALTER TABLE "agent_run_events" ADD CONSTRAINT "agent_run_events_runId_fkey" FOREIGN KEY ("runId") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_tool_calls" ADD CONSTRAINT "agent_tool_calls_runId_fkey" FOREIGN KEY ("runId") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_artifacts" ADD CONSTRAINT "agent_artifacts_runId_fkey" FOREIGN KEY ("runId") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_approvals" ADD CONSTRAINT "agent_approvals_runId_fkey" FOREIGN KEY ("runId") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eval_cases" ADD CONSTRAINT "eval_cases_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "eval_suites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "eval_suites"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- INV-5: the run event log is append-only. UPDATE and DELETE are rejected
-- unless the retention job sets `agent.retention_purge = 'on'` for its
-- transaction (SET LOCAL), which is the only sanctioned removal path.
CREATE OR REPLACE FUNCTION agent_run_events_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('agent.retention_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'agent_run_events is append-only (% rejected)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER agent_run_events_no_update
  BEFORE UPDATE ON "agent_run_events"
  FOR EACH ROW EXECUTE FUNCTION agent_run_events_append_only();

CREATE TRIGGER agent_run_events_no_delete
  BEFORE DELETE ON "agent_run_events"
  FOR EACH ROW EXECUTE FUNCTION agent_run_events_append_only();

-- Budgets can never be exceeded at the storage layer either (INV-1 defence in depth).
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_usage_within_budget" CHECK (
  "usedAttempts" <= "maxAttempts" AND "usedTokens" <= "maxTokens" AND
  "usedCostMicroUsd" <= "maxCostMicroUsd" AND "usedToolCalls" <= "maxToolCalls" AND
  "usedModelCalls" <= "maxModelCalls" AND "usedOutputBytes" <= "maxOutputBytes"
);
