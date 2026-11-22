import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as cookieParser from 'cookie-parser';
import type { Socket } from 'net';
import { join } from 'path';

import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';

export interface TestApp {
  app: INestApplication;
  prisma: PrismaService;
}

/**
 * Boots the real AppModule with the same middleware/pipes as main.ts — cookie parsing and the same
 * ValidationPipe options — so guards, RolesGuard, the global ThrottlerGuard, and DTO validation all run
 * exactly as they do in production. Each call gets its own app instance (and therefore its own
 * in-memory ThrottlerStorage), so one spec file's request volume never affects another's rate limits.
 *
 * `serveFrontend` additionally serves backend/public, for the UI specs that open the real pages in a
 * browser. AppModule's ServeStaticModule cannot do it here: it picks its loader while the testing
 * module compiles, before createNestApplication() has given it an HTTP adapter, and so serves nothing.
 */
export async function createTestApp(
  options: { serveFrontend?: boolean } = {},
): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>();
  if (options.serveFrontend) {
    app.useStaticAssets(join(__dirname, '..', '..', 'public'));
  }
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.init();

  // supertest lazily starts the underlying http.Server (app.init() only calls listen(0) via Nest's
  // adapter internals, it doesn't bind a real port) and, being unaware app.close() is coming, leaves
  // keep-alive sockets open after each response completes. server.close() alone only stops accepting
  // new connections — it does not forcibly end already-open keep-alive sockets — so tracking and
  // destroying them ourselves on teardown is the clean-teardown alternative to --forceExit.
  const httpServer = app.getHttpServer();
  const sockets = new Set<Socket>();
  httpServer.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  (app as unknown as { __testSockets: Set<Socket> }).__testSockets = sockets;

  const prisma = app.get(PrismaService);

  return { app, prisma };
}

/**
 * Forgets the request counts of the global rate limit (100 requests/minute per client).
 * A UI spec drives several whole pages through one app from one address, which a real
 * deployment never sees from a single person in a minute; it calls this between pages
 * rather than have the limit — which is not what it tests — decide its outcome.
 */
export function resetRateLimit(testApp: TestApp): void {
  const storage = testApp.app.get(ThrottlerStorage, { strict: false }) as {
    storage?: Map<
      string,
      { totalHits: Map<string, number>; isBlocked: boolean }
    >;
  };
  storage.storage?.forEach((entry) => {
    entry.isBlocked = false;
    entry.totalHits.forEach((_, name) => entry.totalHits.set(name, 0));
  });
}

export async function closeTestApp(testApp: TestApp): Promise<void> {
  const sockets = (testApp.app as unknown as { __testSockets?: Set<Socket> })
    .__testSockets;
  sockets?.forEach((socket) => socket.destroy());

  // ThrottlerStorageService schedules a real setTimeout (up to the full 60s window) for every
  // throttled request — every request in this app, since ThrottlerGuard is global. It clears them via
  // its own onApplicationShutdown() hook, which app.close() triggers automatically for most providers;
  // calling it explicitly here as well is a harmless, deterministic belt-and-suspenders.
  const throttlerStorage = testApp.app.get(ThrottlerStorage, {
    strict: false,
  });
  throttlerStorage?.onApplicationShutdown?.();

  // app.close() already triggers PrismaService.onModuleDestroy() -> $disconnect() for every provider
  // in this app's own DI container; calling it again here was redundant, not the actual source of the
  // native query-engine's own bounded (tens-of-seconds) shutdown tail (confirmed by bisection: removing
  // the extra call didn't change that tail — see PR notes / final report for what genuinely helped).
  await testApp.app.close();
}
