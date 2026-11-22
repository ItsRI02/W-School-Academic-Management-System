import { Injectable, Logger } from '@nestjs/common';

import { NotificationStatus } from '../../generated/prisma/client';
import { PrismaClientLike } from '../common/teaching-assignment.util';
import { PrismaService } from '../prisma/prisma.service';
import { emailConfig, isEmailAddress } from './email.config';
import { EmailDeliveryError } from './email.errors';
import { NotificationData, renderEmail } from './email.templates';
import { EmailTransport, maskEmail } from './email.transport';

export type NotificationInput = {
  type: string;
  /** Idempotency key: enqueueing the same key twice keeps the first row and adds nothing. */
  dedupeKey: string;
  recipientEmail: string | null;
  recipientName?: string | null;
  recipientId?: string | null;
  reportId?: string | null;
  data: NotificationData;
};

/** Returns why a queued message should no longer be sent, or null to send it. */
export type NotificationGuard = (
  notification: {
    id: string;
    type: string;
    data: unknown;
    reportId: string | null;
  },
  /** The outbox's clock for this pass. */
  now: Date,
) => Promise<string | null>;

/** Wait before attempt 2, 3, 4, … (minutes). The last value repeats. */
const RETRY_BACKOFF_MINUTES = [1, 5, 15, 60, 180];
/** A row stuck in SENDING this long belonged to a worker that died mid-send. */
const STALE_CLAIM_MS = 10 * 60_000;

/**
 * The email outbox.
 *
 * enqueue() only writes rows — callers do it inside the transaction of the event
 * that causes the email, so "the report was submitted" and "its emails are owed"
 * commit together and no provider outage can fail a request. processPending()
 * delivers them later, claims each row first (so two workers never send the same
 * message), retries with a backoff, and gives up into FAILED after
 * EMAIL_MAX_ATTEMPTS, where SUPER_ADMIN can see and requeue it.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly guards = new Map<string, NotificationGuard>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly transport: EmailTransport,
  ) {}

  /** A check run just before sending, e.g. "is this report still missing?". */
  registerGuard(type: string, guard: NotificationGuard): void {
    this.guards.set(type, guard);
  }

  /** Queues messages; returns how many were new (the rest already existed). */
  async enqueue(
    db: PrismaClientLike,
    items: NotificationInput[],
  ): Promise<number> {
    if (items.length === 0) return 0;

    const result = await db.notification.createMany({
      data: items.map((item) => {
        const address = item.recipientEmail?.trim() || null;
        // An address the provider would reject anyway is not worth five attempts.
        const email = address && isEmailAddress(address) ? address : null;
        const reason = !address
          ? 'Recipient has no email address'
          : `Recipient email address is not valid: ${address}`;
        return {
          type: item.type,
          dedupeKey: item.dedupeKey,
          recipientEmail: address,
          recipientName: item.recipientName ?? null,
          recipientId: item.recipientId ?? null,
          reportId: item.reportId ?? null,
          data: item.data,
          // Recorded rather than dropped, so "who was not reminded, and why" is answerable.
          status: email
            ? NotificationStatus.PENDING
            : NotificationStatus.SKIPPED,
          lastError: email ? null : reason,
        };
      }),
      skipDuplicates: true,
    });
    return result.count;
  }

  /** Delivers due messages. Safe to call concurrently and repeatedly. */
  async processPending(
    limit = 25,
    now: Date = new Date(),
  ): Promise<{ sent: number; failed: number; skipped: number }> {
    const outcome = { sent: 0, failed: 0, skipped: 0 };
    const config = emailConfig();

    await this.prisma.notification.updateMany({
      where: {
        status: NotificationStatus.SENDING,
        claimedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) },
      },
      data: { status: NotificationStatus.PENDING, claimedAt: null },
    });

    if (!config.configured) {
      // Not queued for later: a reminder delivered days after the provider is finally
      // configured would be worse than none. The row keeps the reason.
      const skipped = await this.prisma.notification.updateMany({
        where: { status: NotificationStatus.PENDING },
        data: {
          status: NotificationStatus.SKIPPED,
          lastError: `Email is not configured: ${config.problem}`,
        },
      });
      outcome.skipped = skipped.count;
      return outcome;
    }

    const due = await this.prisma.notification.findMany({
      where: {
        status: NotificationStatus.PENDING,
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });

    for (const row of due) {
      const claimed = await this.prisma.notification.updateMany({
        where: { id: row.id, status: NotificationStatus.PENDING },
        // The real time of the claim (a pass can be long), for the stale-claim reset.
        data: { status: NotificationStatus.SENDING, claimedAt: new Date() },
      });
      if (claimed.count !== 1) continue; // another worker has it

      try {
        const reason = await this.guards.get(row.type)?.(row, now);
        if (reason) {
          await this.prisma.notification.update({
            where: { id: row.id },
            data: {
              status: NotificationStatus.SKIPPED,
              lastError: reason,
              claimedAt: null,
            },
          });
          outcome.skipped += 1;
          continue;
        }

        const rendered = renderEmail(
          row.type,
          row.data as NotificationData,
          config.appUrl,
        );
        const providerMessageId = await this.transport.send({
          to: row.recipientEmail!,
          toName: row.recipientName,
          ...rendered,
        });

        await this.prisma.notification.update({
          where: { id: row.id },
          data: {
            status: NotificationStatus.SENT,
            attempts: row.attempts + 1,
            sentAt: new Date(),
            providerMessageId,
            // In test mode the row records where the email really went: SENT
            // must never read as "the teacher received it" once test mode is off.
            ...(config.redirectAllTo
              ? {
                  data: {
                    ...(row.data as object),
                    redirectedTo: config.redirectAllTo,
                  },
                }
              : {}),
            lastError: null,
            nextAttemptAt: null,
            claimedAt: null,
          },
        });
        outcome.sent += 1;
        this.logger.log(
          `${row.type} ${row.id} sent to ${maskEmail(row.recipientEmail!)}`,
        );
      } catch (error) {
        const attempts = row.attempts + 1;
        // A permanent failure (revoked authorization, rejected recipient, missing
        // permission) is not retried: five identical refusals would only delay
        // the moment SUPER_ADMIN sees it. Anything else waits and tries again.
        const permanent =
          error instanceof EmailDeliveryError && error.permanent;
        const givenUp = permanent || attempts >= config.maxAttempts;
        const message = (
          error instanceof Error ? error.message : String(error)
        ).slice(0, 500);
        const backoff = Math.max(
          RETRY_BACKOFF_MINUTES[
            Math.min(attempts - 1, RETRY_BACKOFF_MINUTES.length - 1)
          ],
          error instanceof EmailDeliveryError
            ? (error.retryAfterMinutes ?? 0)
            : 0,
        );

        await this.prisma.notification.update({
          where: { id: row.id },
          data: {
            status: givenUp
              ? NotificationStatus.FAILED
              : NotificationStatus.PENDING,
            attempts,
            lastError: message,
            nextAttemptAt: givenUp
              ? null
              : new Date(now.getTime() + backoff * 60_000),
            claimedAt: null,
          },
        });
        outcome.failed += 1;
        // Type, id and masked recipient only — never the subject or body.
        this.logger.warn(
          `${row.type} ${row.id} to ${maskEmail(row.recipientEmail ?? '')} failed (attempt ${attempts}/${config.maxAttempts}${permanent ? ', permanent' : ''}): ${message}`,
        );
      }
    }

    return outcome;
  }

  async counts(): Promise<Record<NotificationStatus, number>> {
    const rows = await this.prisma.notification.groupBy({
      by: ['status'],
      _count: { _all: true },
    });
    const counts = Object.fromEntries(
      Object.values(NotificationStatus).map((status) => [status, 0]),
    ) as Record<NotificationStatus, number>;
    for (const row of rows) counts[row.status] = row._count._all;
    return counts;
  }

  /** Messages that were not delivered — for the SUPER_ADMIN integrations panel. */
  async listProblems(limit = 50) {
    const rows = await this.prisma.notification.findMany({
      where: {
        OR: [
          { status: NotificationStatus.FAILED },
          { status: NotificationStatus.SKIPPED },
          { status: NotificationStatus.PENDING, attempts: { gt: 0 } },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      status: row.status,
      recipientName: row.recipientName,
      recipientEmail: row.recipientEmail,
      reportId: row.reportId,
      attempts: row.attempts,
      lastError: row.lastError,
      nextAttemptAt: row.nextAttemptAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  /** The latest messages the provider accepted, with the id to look them up by. */
  async listRecentlySent(limit = 20) {
    const rows = await this.prisma.notification.findMany({
      where: { status: NotificationStatus.SENT },
      orderBy: { sentAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      recipientName: row.recipientName,
      recipientEmail: row.recipientEmail,
      sentAt: row.sentAt,
      attempts: row.attempts,
      providerMessageId: row.providerMessageId,
      // Set when it was sent in test mode: then this address, not the recipient, got it.
      redirectedTo:
        (row.data as { redirectedTo?: string } | null)?.redirectedTo ?? null,
    }));
  }

  /** Puts FAILED messages back in the queue with a fresh attempt budget. */
  async retryFailed(): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: { status: NotificationStatus.FAILED },
      data: {
        status: NotificationStatus.PENDING,
        attempts: 0,
        nextAttemptAt: null,
        claimedAt: null,
      },
    });
    return result.count;
  }
}
