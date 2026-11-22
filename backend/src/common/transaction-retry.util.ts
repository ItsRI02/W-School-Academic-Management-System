import { Prisma } from '../../generated/prisma/client';

/** Postgres serialization-failure code, surfaced by Prisma as P2034 on a Serializable transaction. */
function isSerializationFailure(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2034'
  );
}

/** Postgres unique-violation code, surfaced by Prisma as P2002. */
function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/**
 * Retries a Serializable-transaction callback a few times on a serialization conflict —
 * the standard way to keep a check-then-write sequence (capacity checks, idempotent
 * check-ins, etc.) safe under genuinely concurrent requests without a manual row lock.
 *
 * `retryOnUniqueConflict` additionally retries a P2002. Use it only where the whole
 * transaction is an idempotent find-or-create: a unique violation then means a
 * concurrent request inserted the row first, and the retry's read will find it. It is
 * off by default because for most callers (enrollment, for one) a P2002 is a genuine
 * business conflict that must surface as a 409 rather than be retried.
 *
 * A P2002 cannot be caught and recovered from *inside* a Postgres transaction — the
 * transaction is already aborted at that point — so retrying the whole callback is the
 * only correct way to converge on the existing row.
 */
export async function withSerializableRetry<T>(
  run: () => Promise<T>,
  attempts = 3,
  options: { retryOnUniqueConflict?: boolean } = {},
): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      const retryable =
        isSerializationFailure(error) ||
        (options.retryOnUniqueConflict === true && isUniqueViolation(error));
      if (!retryable) {
        throw error;
      }
    }
  }
  throw lastError;
}
