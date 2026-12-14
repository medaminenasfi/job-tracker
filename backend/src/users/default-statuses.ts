type Queryable = {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;
};

/**
 * Seeds the 7 default Kanban statuses for a user who has none yet. Shared by
 * the status list AND job creation: a brand-new account that saves its first
 * job from the extension, before ever opening the board, must not be rejected
 * with "Status is not configured". Idempotent and safe under concurrent calls
 * (UNIQUE (user_id, name) + ON CONFLICT DO NOTHING).
 */
export async function ensureDefaultStatuses(
  db: Queryable,
  userId: string,
): Promise<void> {
  const existing = await db.query(
    'SELECT 1 FROM job_statuses WHERE user_id = $1 LIMIT 1',
    [userId],
  );
  if (existing.rows.length) return;
  await db.query(
    `
    INSERT INTO job_statuses (user_id, name, color, position, is_default)
    SELECT $1, defaults.name, defaults.color, defaults.position, true
    FROM (VALUES
      ('SAVED', 'sky', 0), ('APPLIED', 'blue', 1), ('ACCEPTED', 'violet', 2),
      ('INTERVIEW', 'amber', 3), ('OFFER', 'emerald', 4), ('REJECTED', 'rose', 5),
      ('WITHDRAWN', 'slate', 6)
    ) AS defaults(name, color, position)
    ON CONFLICT (user_id, name) DO NOTHING
  `,
    [userId],
  );
}
