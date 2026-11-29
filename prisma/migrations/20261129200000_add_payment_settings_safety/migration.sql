ALTER TABLE "Workspace" ADD COLUMN "invoicePaymentDetailsChangedAt" TIMESTAMP(3);
ALTER TABLE "InvoicePaymentEmail" ALTER COLUMN "invoiceId" DROP NOT NULL;

CREATE TYPE "PaymentSettingsAction" AS ENUM (
    'CONNECTION_ADDED', 'CONNECTION_UPDATED', 'CONNECTION_DEFAULT_CHANGED',
    'CONNECTION_DISCONNECTED', 'CONNECTION_INVALIDATED', 'CONNECTION_RECONNECTED',
    'CONNECTION_WEBHOOK_CONFIGURED', 'INVOICE_ACCOUNT_SELECTED', 'INVOICE_ACCOUNT_CLEARED',
    'INVOICE_ACCOUNT_DETAILS_CHANGED'
);
CREATE TABLE "PaymentSettingsAudit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "actorUserId" TEXT,
    "action" "PaymentSettingsAction" NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PaymentSettingsAudit_workspaceId_createdAt_idx" ON "PaymentSettingsAudit"("workspaceId", "createdAt");

ALTER TABLE "PaymentSettingsAudit" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "PaymentSettingsAudit" FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE "PaymentSettingsAudit" FROM %I', client_role);
        END IF;
    END LOOP;
END $$;
