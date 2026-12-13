// The application can deploy before the database enum migration is applied.
export async function supportsStarterCheckout(db) {
  const [row] = await db.$queryRaw`
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_enum
      WHERE enumtypid = to_regtype('"Plan"') AND enumlabel = 'STARTER'
    ) AS ready
  `
  return row?.ready === true
}
