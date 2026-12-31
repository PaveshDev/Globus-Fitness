ALTER TYPE "Role" ADD VALUE 'WALK_IN';

CREATE TABLE "DayPassSale" (
  "id" UUID PRIMARY KEY,
  "cashierId" UUID NOT NULL,
  "amountMinor" INTEGER NOT NULL CHECK ("amountMinor" > 0),
  "sandbox" BOOLEAN NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

UPDATE "Plan" SET "amountMinor" = 300000 WHERE id = 'monthly' AND currency = 'LKR';
