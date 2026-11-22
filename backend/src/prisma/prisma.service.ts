import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '../../generated/prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    super({
      // Legacy columns that no code reads any more (see schema.prisma). Omitting
      // them here keeps them out of every query result — and so out of every API
      // response — without a destructive migration to drop them.
      omit: {
        course: { specialization: true },
        weeklyReport: {
          sheetSyncStatus: true,
          sheetSyncAttempts: true,
          sheetSyncError: true,
          sheetSyncNextAttemptAt: true,
          sheetSyncClaimedAt: true,
          sheetSyncedAt: true,
        },
      },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
