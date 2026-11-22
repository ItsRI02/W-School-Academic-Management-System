import { withSerializableRetry } from './transaction-retry.util';
import { Prisma } from '../../generated/prisma/client';

/**
 * P2-002 / P2-007 regression suite for the retry primitive itself.
 *
 * A P2002 cannot be caught and recovered from inside a Postgres transaction — the
 * transaction is already aborted — so the only correct way for an idempotent
 * find-or-create to converge on a concurrently-inserted row is to retry the whole
 * callback. That is opt-in, because for enrollment a P2002 is a genuine business
 * conflict that must surface as a 409 rather than be retried away.
 */

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('boom', {
    code,
    clientVersion: 'test',
  });

const SERIALIZATION_FAILURE = 'P2034';
const UNIQUE_VIOLATION = 'P2002';

describe('withSerializableRetry', () => {
  it('returns the first successful result without retrying', async () => {
    const run = jest.fn().mockResolvedValue('ok');

    await expect(withSerializableRetry(run)).resolves.toBe('ok');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('retries a serialization failure and returns the eventual success', async () => {
    const run = jest
      .fn()
      .mockRejectedValueOnce(prismaError(SERIALIZATION_FAILURE))
      .mockResolvedValue('ok');

    await expect(withSerializableRetry(run)).resolves.toBe('ok');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('gives up after the attempt budget and rethrows the last error', async () => {
    const run = jest.fn().mockRejectedValue(prismaError(SERIALIZATION_FAILURE));

    await expect(withSerializableRetry(run, 3)).rejects.toMatchObject({
      code: SERIALIZATION_FAILURE,
    });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('does NOT retry a unique violation by default', async () => {
    // Enrollment relies on this: a duplicate active enrollment is a real 409,
    // not a race to be retried.
    const run = jest.fn().mockRejectedValue(prismaError(UNIQUE_VIOLATION));

    await expect(withSerializableRetry(run)).rejects.toMatchObject({
      code: UNIQUE_VIOLATION,
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('retries a unique violation when the caller opts in, converging on the winner', async () => {
    const run = jest
      .fn()
      .mockRejectedValueOnce(prismaError(UNIQUE_VIOLATION))
      .mockResolvedValue('found-the-existing-row');

    await expect(
      withSerializableRetry(run, 3, { retryOnUniqueConflict: true }),
    ).resolves.toBe('found-the-existing-row');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('still rethrows a unique violation that never resolves, rather than looping', async () => {
    const run = jest.fn().mockRejectedValue(prismaError(UNIQUE_VIOLATION));

    await expect(
      withSerializableRetry(run, 3, { retryOnUniqueConflict: true }),
    ).rejects.toMatchObject({ code: UNIQUE_VIOLATION });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('never retries an ordinary application error', async () => {
    const run = jest.fn().mockRejectedValue(new Error('validation failed'));

    await expect(
      withSerializableRetry(run, 3, { retryOnUniqueConflict: true }),
    ).rejects.toThrow('validation failed');
    expect(run).toHaveBeenCalledTimes(1);
  });
});
