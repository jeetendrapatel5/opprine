ALTER TYPE "InvoiceStatus" ADD VALUE 'PAYMENT_REPORTED';
ALTER TYPE "ProjectActivityType" ADD VALUE 'INVOICE_PAYMENT_REPORTED';
ALTER TYPE "ProjectActivityType" ADD VALUE 'INVOICE_PAYMENT_REJECTED';
ALTER TYPE "ProjectActivityType" ADD VALUE 'INVOICE_PAID';

CREATE TYPE "InvoicePaymentMethod" AS ENUM ('RAZORPAY', 'PAYPAL', 'BANK_TRANSFER');
ALTER TABLE "InvoicePayment" ALTER COLUMN "provider" TYPE "InvoicePaymentMethod"
    USING ("provider"::text::"InvoicePaymentMethod");

CREATE TYPE "InvoicePaymentReportStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');
CREATE TABLE "InvoicePaymentReport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "invoiceId" TEXT NOT NULL REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "status" "InvoicePaymentReportStatus" NOT NULL DEFAULT 'PENDING',
    "transactionReference" TEXT,
    "proofPublicId" TEXT,
    "proofExtension" TEXT,
    "rejectionNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "InvoicePaymentReport_workspaceId_invoiceId_createdAt_idx"
    ON "InvoicePaymentReport"("workspaceId", "invoiceId", "createdAt");
CREATE UNIQUE INDEX "InvoicePaymentReport_one_pending_per_invoice"
    ON "InvoicePaymentReport"("invoiceId") WHERE ("status" = 'PENDING');

CREATE TABLE "InvoicePaymentEmail" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "invoiceId" TEXT NOT NULL REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttempt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3)
);
CREATE INDEX "InvoicePaymentEmail_sentAt_nextAttempt_idx" ON "InvoicePaymentEmail"("sentAt", "nextAttempt");

-- Payment proof and notification data are server-only.
ALTER TABLE "InvoicePaymentReport" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InvoicePaymentEmail" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "InvoicePaymentReport", "InvoicePaymentEmail" FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE "InvoicePaymentReport", "InvoicePaymentEmail" FROM %I', client_role);
        END IF;
    END LOOP;
END $$;
