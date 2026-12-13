ALTER TABLE "BankAccount"
    ADD COLUMN "workspaceId" TEXT,
    ADD COLUMN "isInvoiceAccount" BOOLEAN NOT NULL DEFAULT false,
    ADD CONSTRAINT "BankAccount_workspaceId_fkey"
        FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "BankAccount_invoice_account_requires_workspace"
        CHECK (NOT "isInvoiceAccount" OR "workspaceId" IS NOT NULL);

CREATE INDEX "BankAccount_workspaceId_idx" ON "BankAccount"("workspaceId");
CREATE UNIQUE INDEX "BankAccount_one_invoice_account_per_workspace"
    ON "BankAccount"("workspaceId") WHERE ("isInvoiceAccount");

CREATE SEQUENCE "Invoice_bankTransferReference_seq" START WITH 1000;
ALTER TABLE "Invoice"
    ADD COLUMN "bankTransferReference" TEXT
    NOT NULL DEFAULT ('INV-'::text || (nextval('"Invoice_bankTransferReference_seq"'::regclass))::text);
ALTER SEQUENCE "Invoice_bankTransferReference_seq" OWNED BY "Invoice"."bankTransferReference";
CREATE UNIQUE INDEX "Invoice_bankTransferReference_key" ON "Invoice"("bankTransferReference");

CREATE TABLE "InvoiceBankReveal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "invoiceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "InvoiceBankReveal_workspaceId_invoiceId_createdAt_idx"
    ON "InvoiceBankReveal"("workspaceId", "invoiceId", "createdAt");

CREATE TABLE "InvoiceBankRateLimit" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "hits" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "InvoiceBankRateLimit_expiresAt_idx" ON "InvoiceBankRateLimit"("expiresAt");

-- Bank data and reveal controls are accessed through server-side Prisma only.
ALTER TABLE "BankAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InvoiceBankReveal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InvoiceBankRateLimit" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "BankAccount", "InvoiceBankReveal", "InvoiceBankRateLimit" FROM PUBLIC;

DO $$
DECLARE client_role text;
BEGIN
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE "BankAccount", "InvoiceBankReveal", "InvoiceBankRateLimit" FROM %I', client_role);
        END IF;
    END LOOP;
END $$;
