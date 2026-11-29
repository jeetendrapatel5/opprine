-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "paymentMode" "PaymentConnectionMode" NOT NULL DEFAULT 'LIVE';

-- CreateTable
CREATE TABLE "InvoicePaymentAttempt" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "providerOrderId" TEXT,
    "approvalUrl" TEXT,
    "returnState" TEXT,
    "currency" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "provisioningUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoicePaymentAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoicePayment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "provider" "PaymentProvider" NOT NULL,
    "providerPaymentId" TEXT NOT NULL,
    "mode" "PaymentConnectionMode" NOT NULL,
    "currency" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoicePayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePaymentAttempt_invoiceId_key" ON "InvoicePaymentAttempt"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePaymentAttempt_returnState_key" ON "InvoicePaymentAttempt"("returnState");

-- CreateIndex
CREATE INDEX "InvoicePaymentAttempt_workspaceId_connectionId_idx" ON "InvoicePaymentAttempt"("workspaceId", "connectionId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePaymentAttempt_connectionId_providerOrderId_key" ON "InvoicePaymentAttempt"("connectionId", "providerOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePayment_invoiceId_key" ON "InvoicePayment"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePayment_providerPaymentId_key" ON "InvoicePayment"("providerPaymentId");

-- CreateIndex
CREATE INDEX "InvoicePayment_workspaceId_paidAt_idx" ON "InvoicePayment"("workspaceId", "paidAt");

-- AddForeignKey
ALTER TABLE "InvoicePaymentAttempt" ADD CONSTRAINT "InvoicePaymentAttempt_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePaymentAttempt" ADD CONSTRAINT "InvoicePaymentAttempt_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePaymentAttempt" ADD CONSTRAINT "InvoicePaymentAttempt_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "PaymentConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
