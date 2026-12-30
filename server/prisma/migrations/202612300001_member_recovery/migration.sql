ALTER TABLE "User" ALTER COLUMN "nic" DROP NOT NULL;

CREATE TABLE "AccountChallenge" (
  "id" UUID PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "purpose" TEXT NOT NULL,
  "phone" VARCHAR(12) NOT NULL,
  "sessionId" UUID,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "grantHash" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "AccountChallenge_userId_purpose_key" ON "AccountChallenge"("userId", "purpose");
CREATE INDEX "AccountChallenge_expiresAt_idx" ON "AccountChallenge"("expiresAt");
