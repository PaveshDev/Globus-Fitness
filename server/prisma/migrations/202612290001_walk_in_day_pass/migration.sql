BEGIN;
-- Preserve historical payment links while retiring longer terms.
UPDATE "Plan" SET active = false WHERE id IN ('quarterly', 'half-year', 'annual');
INSERT INTO "Plan" (id, title, "amountMinor", currency, months, active)
VALUES ('monthly', 'Monthly membership', 250000, 'LKR', 1, true),
       ('day-pass', 'Day pass', 15000, 'LKR', 0, true)
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, "amountMinor" = EXCLUDED."amountMinor",
  currency = EXCLUDED.currency, months = EXCLUDED.months, active = true;
COMMIT;
