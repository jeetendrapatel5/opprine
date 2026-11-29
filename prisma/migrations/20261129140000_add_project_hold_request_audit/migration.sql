ALTER TYPE "NotificationType" ADD VALUE 'PROJECT_HOLD_REQUESTED';

ALTER TYPE "ProjectActivityType" ADD VALUE 'PROJECT_HOLD_REQUESTED';
ALTER TYPE "ProjectActivityType" ADD VALUE 'PROJECT_HOLD_REQUEST_APPROVED';
ALTER TYPE "ProjectActivityType" ADD VALUE 'PROJECT_HOLD_REQUEST_DECLINED';

ALTER TABLE "ProjectHoldRequest" ADD COLUMN "clientId" TEXT;

CREATE INDEX "ProjectHoldRequest_clientId_idx" ON "ProjectHoldRequest"("clientId");

ALTER TABLE "ProjectHoldRequest" ADD CONSTRAINT "ProjectHoldRequest_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
