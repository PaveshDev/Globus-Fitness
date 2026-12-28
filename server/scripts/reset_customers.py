"""Preview with python server/scripts/reset_customers.py. Add --apply for a confirmed reset.
Pause registrations and workers first. Uses the backend's Node dependencies and DATABASE_URL.
Only PostgreSQL data is affected. External backups, uploaded files and WhatsApp chats remain.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys

SERVER = Path(__file__).resolve().parents[1]

# Reuse the installed database driver. Never pass the connection URL on the command line.
BRIDGE = """
import pg from 'pg'
import {readFileSync} from 'node:fs'
try {
  const url = new URL(process.env.DATABASE_URL)
  if (!['127.0.0.1','localhost','[::1]'].includes(url.hostname))
    url.searchParams.set('sslmode','verify-full')
  const db = new pg.Client({connectionString:url.toString(),connectionTimeoutMillis:15000})
  try {
    await db.connect()
    const {sql,target} = JSON.parse(readFileSync(0,'utf8'))
    if (target && (url.host !== target.host || db.database !== target.database)) throw Error()
    const result = await db.query(sql)
    console.log(JSON.stringify({host:url.host, ...result.find(r=>r.rows.length).rows[0]}))
  } finally {await db.end()}
} catch {process.exitCode = 1}
"""

SCOPE = """
WITH members AS (SELECT id,phone FROM "User" WHERE role='MEMBER'),
payments AS (SELECT id FROM "Payment" WHERE "userId" IN (SELECT id FROM members)),
jobs AS (SELECT key FROM "AgentJob" WHERE kind <> 'setting' AND
  ("userId" IN (SELECT id FROM members)
   OR ("userId" IS NULL AND (payload->>'phone' IN (SELECT phone FROM members)
     OR payload->>'remote' IN (SELECT remote FROM "AgentJob" WHERE "userId" IN (SELECT id FROM members)))))),
subjects AS (SELECT id::text FROM members UNION SELECT id::text FROM payments
  UNION SELECT key FROM jobs UNION SELECT encode(sha256(convert_to(phone,'UTF8')),'hex') FROM members)
"""
COUNTS = """
SELECT current_database() AS database,
 (SELECT count(*) FROM "User" WHERE role='ADMIN') AS admins,
 (SELECT count(*) FROM members) AS customers,
 (SELECT count(*) FROM "Session" WHERE "userId" IN (SELECT id FROM members)) AS sessions,
 (SELECT count(*) FROM "AgentMembership" WHERE "userId" IN (SELECT id FROM members)) AS memberships,
 (SELECT count(*) FROM payments) AS payments,
 (SELECT count(*) FROM "AdmissionApproval" WHERE "paymentId" IN (SELECT id FROM payments)) AS approvals,
 (SELECT count(*) FROM "Receipt" WHERE "paymentId" IN (SELECT id FROM payments)) AS receipts,
 (SELECT count(*) FROM jobs) AS jobs,
 (SELECT count(*) FROM "AgentEvent" WHERE subject IN (SELECT * FROM subjects)
    OR actor IN (SELECT id::text FROM members)) AS events,
 (SELECT count(*) FROM "AgentJob" WHERE state='running' AND key IN (SELECT key FROM jobs)) AS running;
"""
DELETE = """
DELETE FROM "AgentEvent" WHERE subject IN (SELECT * FROM subjects) OR actor IN (SELECT id::text FROM members);
DELETE FROM "AgentJob" WHERE key IN (SELECT key FROM jobs);
DELETE FROM "Receipt" WHERE "paymentId" IN (SELECT id FROM payments);
DELETE FROM "Payment" WHERE id IN (SELECT id FROM payments);
DELETE FROM "User" WHERE role='MEMBER';
"""


def query(sql, target=None):
    result = subprocess.run(
        ['node', '--env-file-if-exists=.env', '--input-type=module', '-e', BRIDGE],
        cwd=SERVER, input=json.dumps(dict(sql=sql, target=target)), text=True, capture_output=True, timeout=60, check=True)
    values = json.loads(result.stdout)
    return {k: v if k in ('host', 'database') else int(v) for k, v in values.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true', help='Delete all MEMBER accounts after confirmation')
    args = parser.parse_args()
    preview = query('BEGIN READ ONLY; SET LOCAL search_path=public;' + SCOPE + COUNTS + 'ROLLBACK;')
    print('Preview (both live and sandbox records)')
    for field, value in preview.items():
        print(field, value)
    if not args.apply:
        return
    if not preview['admins'] or preview['running']:
        sys.exit('Reset blocked. Check admin accounts and pause active jobs.')
    phrase = f"DELETE {preview['customers']} CUSTOMERS FROM {preview['database']}"
    if input(f'Type {phrase} to confirm permanent deletion\n') != phrase:
        sys.exit('Cancelled.')
    sql = """BEGIN; SET LOCAL search_path=public; SET LOCAL lock_timeout='5s';
    LOCK TABLE "User","Session","Payment","AdmissionApproval","Receipt","AgentMembership",
      "AgentJob","AgentEvent" IN SHARE ROW EXCLUSIVE MODE;
    """
    # Verify the exact preview again inside the locked transaction before any delete.
    sql += SCOPE + COUNTS
    sql += 'CREATE TEMP TABLE snapshot ON COMMIT DROP AS ' + SCOPE + COUNTS
    sql += """DO $$ BEGIN IF NOT EXISTS (SELECT FROM snapshot WHERE admins > 0 AND running=0 AND """
    sql += ' AND '.join(f'{k}={v}' for k, v in preview.items() if isinstance(v, int))
    sql += ") THEN RAISE EXCEPTION 'Preview changed'; END IF; END $$;"
    for statement in DELETE.strip().splitlines():
        sql += SCOPE + statement
    query(sql + 'COMMIT;', preview)
    print('Customer reset committed. Admin accounts and club settings retained.')


if __name__ == '__main__':
    try:
        main()
    except (OSError, subprocess.SubprocessError, ValueError, EOFError):
        sys.exit('Could not confirm reset. Check the connection and run the preview again.')
