CREATE TABLE "ClientRequestFile" (
    "requestId" TEXT NOT NULL REFERENCES "ClientRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "position" INTEGER NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "filePublicId" TEXT NOT NULL,
    CONSTRAINT "ClientRequestFile_pkey" PRIMARY KEY ("requestId", "position")
);

CREATE TABLE "ClientRequestUpload" (
    "requestId" TEXT NOT NULL PRIMARY KEY REFERENCES "ClientRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "uploadId" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "body" BYTEA NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX "ClientRequestUpload_expiresAt_idx" ON "ClientRequestUpload"("expiresAt");

ALTER TABLE "ClientRequestFile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientRequestUpload" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "ClientRequestFile", "ClientRequestUpload" FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE "ClientRequestFile", "ClientRequestUpload" FROM %I', client_role);
        END IF;
    END LOOP;
END $$;
