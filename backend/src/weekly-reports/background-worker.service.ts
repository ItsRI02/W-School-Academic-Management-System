import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';

type Job = { name: string; order: number; run: () => Promise<unknown> };

/**
 * The one background loop of the application: every pass enqueues due reminders,
 * and delivers queued emails.
 *
 * It is a plain in-process interval on purpose. All the state that matters lives
 * in PostgreSQL (the Notification outbox), every job
 * claims its rows before working on them and is idempotent, so a pass can be
 * repeated, interrupted by a redeploy, or run by two instances at once without
 * sending anything twice — which is everything a queue or a cron library would
 * have added here.
 *
 * | Variable                         | Default               | Meaning                          |
 * | -------------------------------- | --------------------- | -------------------------------- |
 * | BACKGROUND_JOBS_ENABLED          | true (false in tests) | run the loop in this process     |
 * | BACKGROUND_JOBS_INTERVAL_SECONDS | 60                    | seconds between two passes       |
 */
@Injectable()
export class BackgroundWorkerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(BackgroundWorkerService.name);
  private readonly jobs: Job[] = [];
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private rerun = false;

  /** Jobs register themselves; `order` fixes the sequence inside a pass. */
  register(name: string, order: number, run: () => Promise<unknown>): void {
    this.jobs.push({ name, order, run });
    this.jobs.sort((a, b) => a.order - b.order);
  }

  enabled(): boolean {
    const raw = process.env.BACKGROUND_JOBS_ENABLED?.trim().toLowerCase();
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return process.env.NODE_ENV !== 'test';
  }

  intervalSeconds(): number {
    const raw = process.env.BACKGROUND_JOBS_INTERVAL_SECONDS?.trim();
    if (!raw) return 60;
    if (!/^[1-9]\d{0,4}$/.test(raw)) {
      throw new Error(
        `Invalid BACKGROUND_JOBS_INTERVAL_SECONDS "${raw}" — expected a whole number of seconds.`,
      );
    }
    return Number(raw);
  }

  onApplicationBootstrap(): void {
    if (!this.enabled()) return;
    this.timer = setInterval(
      () => void this.runOnce(),
      this.intervalSeconds() * 1000,
    );
    // Never keeps the process alive on its own.
    this.timer.unref();
    this.kick();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * "There is new work" — called after a request has committed. Returns at once;
   * the request never waits for an email provider or for Google.
   */
  kick(): void {
    if (!this.enabled()) return;
    setImmediate(() => void this.runOnce());
  }

  /** One full pass. Concurrent calls share a pass and schedule exactly one more after it. */
  runOnce(): Promise<void> {
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = this.pass().finally(() => {
      this.running = null;
      if (this.rerun) {
        this.rerun = false;
        void this.runOnce();
      }
    });
    return this.running;
  }

  private async pass(): Promise<void> {
    for (const job of this.jobs) {
      try {
        await job.run();
      } catch (error) {
        // One failing job must not starve the others, nor stop the next pass.
        this.logger.error(
          `Background job "${job.name}" failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
