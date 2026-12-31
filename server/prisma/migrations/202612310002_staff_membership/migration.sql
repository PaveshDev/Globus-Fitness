ALTER TABLE "User" ADD COLUMN "staffMemberSince" TIMESTAMP(3);

-- Restore the original enrollment only for staff with member history.
UPDATE "User" u SET "staffMemberSince" = u."createdAt"
WHERE u.role = 'WALK_IN' AND (
  EXISTS (SELECT 1 FROM "AgentMembership" m WHERE m."userId" = u.id AND m."registeredHere")
  OR EXISTS (SELECT 1 FROM "Payment" p WHERE p."userId" = u.id)
);
