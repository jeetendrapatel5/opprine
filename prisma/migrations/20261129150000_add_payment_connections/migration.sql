CREATE TYPE "PaymentProvider" AS ENUM ('RAZORPAY', 'PAYPAL');
CREATE TYPE "PaymentConnectionMode" AS ENUM ('TEST', 'LIVE');
CREATE TYPE "PaymentConnectionStatus" AS ENUM ('ACTIVE', 'INVALID', 'DISCONNECTED');

CREATE TABLE "PaymentConnection" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "provider" "PaymentProvider" NOT NULL,
    "mode" "PaymentConnectionMode" NOT NULL,
    "label" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "secretEnc" TEXT NOT NULL,
    "webhookSecretEnc" TEXT,
    "webhookId" TEXT,
    "status" "PaymentConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentConnection_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PaymentConnection_workspaceId_idx" ON "PaymentConnection"("workspaceId");
CREATE UNIQUE INDEX "PaymentConnection_one_default_per_workspace" ON "PaymentConnection"("workspaceId") WHERE ("isDefault");

ALTER TABLE "PaymentConnection" ADD CONSTRAINT "PaymentConnection_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentConnection" ADD CONSTRAINT "PaymentConnection_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
