BEGIN;

CREATE TABLE "ClientRequestRead" (
    "requestId" TEXT NOT NULL REFERENCES "ClientRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClientRequestRead_pkey" PRIMARY KEY ("requestId", "userId")
);

CREATE INDEX "ClientRequestRead_userId_idx" ON "ClientRequestRead"("userId");

-- Past acceptance and cancellation events tell us which staff member acted.
INSERT INTO "ClientRequestRead" ("requestId", "userId", "seenAt")
SELECT r."id", u."id", MIN(a."occurredAt")
FROM "ClientRequest" r
JOIN "ProjectActivity" a ON a."projectId" = r."projectId" AND a."entityId" = r."id"
JOIN "User" u ON u."id" = a."actorUserId"
WHERE r."submittedAt" IS NOT NULL
  AND a."type" IN ('CLIENT_REQUEST_ACCEPTED', 'CLIENT_REQUEST_CANCELLED')
GROUP BY r."id", u."id";

ALTER TABLE "ClientRequestRead" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "ClientRequestRead" FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE "ClientRequestRead" FROM %I', client_role);
        END IF;
    END LOOP;
END $$;

COMMIT;
