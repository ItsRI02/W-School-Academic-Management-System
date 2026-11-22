import { PrismaClient } from '../../generated/prisma/client';

let cachedTables: string[] | null = null;

// Identity/session tables. Excluded from resetDomainData() so a token obtained once in a file's
// beforeAll keeps resolving via JwtStrategy's DB lookup across every test in that file — logging in
// fresh per test would blow through the real, intentionally strict 5-req/60s login throttle almost
// immediately (this is exactly what caused the very first full e2e run to fail nearly every test with
// 429). RefreshToken rows are tied to User rows by FK, so it must be excluded alongside User.
const IDENTITY_TABLES = new Set(['User', 'Branch', 'RefreshToken']);

async function getTables(prisma: PrismaClient): Promise<string[]> {
  if (cachedTables) return cachedTables;

  const rows = await prisma.$queryRawUnsafe<{ table_name: string }[]>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name != '_prisma_migrations'`,
  );
  cachedTables = rows.map((r) => r.table_name);
  return cachedTables;
}

async function truncate(prisma: PrismaClient, tables: string[]): Promise<void> {
  if (tables.length === 0) return;
  const quoted = tables.map((t) => `"${t}"`).join(', ');
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`,
  );
}

/**
 * Wipes EVERY application table, including User/Branch/RefreshToken. Use this once, in a file's
 * top-level beforeAll, before creating that file's fixtures — never in beforeEach/afterEach for a file
 * that logs in once and reuses the token (see resetDomainData below), since wiping User mid-file would
 * invalidate every already-issued token for the rest of that file's tests.
 */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  const tables = await getTables(prisma);
  await truncate(prisma, tables);
}

/**
 * Wipes every table EXCEPT User/Branch/RefreshToken. This is what most e2e spec files should call in
 * beforeEach: it fully isolates the domain data each test creates/asserts on (Students, Enrollments,
 * Attendance, ...) while preserving the identity fixtures + access token obtained once in beforeAll.
 */
export async function resetDomainData(prisma: PrismaClient): Promise<void> {
  const tables = (await getTables(prisma)).filter(
    (t) => !IDENTITY_TABLES.has(t),
  );
  await truncate(prisma, tables);
}
