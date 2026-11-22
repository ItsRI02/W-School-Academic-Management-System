import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';

import { PrismaService } from './prisma.service';

/**
 * Says so, loudly and once at startup, when the database is behind the code.
 *
 * Only `npm run start:prod` applies migrations. Started any other way against a
 * database that has not been migrated, the application boots normally and then
 * answers 500 on every query that touches a new column — "creating a course does
 * not work", with nothing in the response to say why. This turns that into one
 * unmistakable log line naming the missing migrations and the command to run.
 *
 * It only reads and reports: applying migrations stays a deliberate step.
 */
@Injectable()
export class MigrationStatusService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MigrationStatusService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Folder names under prisma/migrations, or null when the folder is not shipped. */
  private localMigrations(): string[] | null {
    const dir = join(process.cwd(), 'prisma', 'migrations');
    if (!existsSync(dir)) return null;
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  }

  /** Migrations present in the code but not applied to the database; null when that cannot be told. */
  async pending(): Promise<string[] | null> {
    const local = this.localMigrations();
    if (local === null) return null;

    let applied: { migration_name: string }[];
    try {
      applied = await this.prisma.$queryRaw<{ migration_name: string }[]>`
        SELECT migration_name FROM _prisma_migrations
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    } catch {
      // No migrations table at all: nothing has ever been applied.
      return local;
    }
    const done = new Set(applied.map((row) => row.migration_name));
    return local.filter((name) => !done.has(name));
  }

  async onApplicationBootstrap(): Promise<void> {
    const pending = await this.pending().catch(() => null);
    if (!pending || pending.length === 0) return;
    this.logger.error(
      `The database is missing ${pending.length} migration(s): ${pending.join(', ')}. ` +
        'Requests that use the new tables or columns will fail with 500 until they are applied — ' +
        'run "npx prisma migrate deploy" against this database (npm run start:prod does it automatically).',
    );
  }
}
