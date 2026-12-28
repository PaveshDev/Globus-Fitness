CREATE TABLE "WhatsAppSession" (
  "id" TEXT PRIMARY KEY,
  "owner" TEXT,
  "leaseUntil" TIMESTAMPTZ,
  "restore" BOOLEAN NOT NULL DEFAULT false,
  "auth" BYTEA,
  "connectedAt" TIMESTAMPTZ
);
