import { Logger } from '@nestjs/common';
import { readdirSync } from 'fs';
import { join } from 'path';

import { MigrationStatusService } from './migration-status.service';

/** The migrations shipped with the code — the real folder, read the same way the service does. */
const local = readdirSync(join(process.cwd(), 'prisma', 'migrations'), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

describe('MigrationStatusService', () => {
  let prisma: { $queryRaw: jest.Mock };
  let service: MigrationStatusService;
  let error: jest.SpyInstance;

  beforeEach(() => {
    prisma = { $queryRaw: jest.fn() };
    service = new MigrationStatusService(prisma as any);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  const applied = (names: string[]) =>
    prisma.$queryRaw.mockResolvedValue(
      names.map((migration_name) => ({ migration_name })),
    );

  it('says nothing when every migration is applied', async () => {
    applied(local);
    expect(await service.pending()).toEqual([]);
    await service.onApplicationBootstrap();
    expect(error).not.toHaveBeenCalled();
  });

  it('names the missing migrations and the command to run when the database is behind', async () => {
    // A database migrated before the weekly-reports work: Course.specialization does not exist
    // there, which is exactly when creating a course answers 500.
    const newest = local[local.length - 1];
    applied(local.slice(0, -1));

    expect(await service.pending()).toEqual([newest]);
    await service.onApplicationBootstrap();

    expect(error).toHaveBeenCalledTimes(1);
    const message = error.mock.calls[0][0] as string;
    expect(message).toContain(newest);
    expect(message).toContain('npx prisma migrate deploy');
  });

  it('treats a database with no migrations table as having nothing applied', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('relation does not exist'));
    expect(await service.pending()).toEqual(local);
  });

  it('never stops the application from starting', async () => {
    prisma.$queryRaw.mockImplementation(() => {
      throw new Error('boom');
    });
    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
  });
});
