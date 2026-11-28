/** Prisma-style URLs carry ?schema=... which node-postgres does not understand. */
export function pgUrl(raw: string | undefined): string {
  if (!raw) throw new Error('DATABASE_URL is required');
  const u = new URL(raw);
  u.searchParams.delete('schema');
  return u.toString();
}
