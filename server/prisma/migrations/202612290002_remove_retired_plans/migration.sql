-- Only remove the retired catalogue entries when no customer history depends on them.
DELETE FROM "Plan" AS p
WHERE p.id IN ('quarterly', 'half-year', 'annual') AND NOT p.active
AND NOT EXISTS (SELECT 1 FROM "Payment" WHERE "planId" = p.id)
AND NOT EXISTS (SELECT 1 FROM "AgentMembership" WHERE "currentPlan" = p.id OR selected = p.id);
