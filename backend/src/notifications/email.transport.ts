import { Injectable, Logger } from '@nestjs/common';

import { emailConfig, isEmailAddress } from './email.config';
import { EmailDeliveryError } from './email.errors';
import { GmailClient } from './gmail.client';
import { buildMimeMessage, toGmailRaw } from './mime';

export type EmailMessage = {
  to: string;
  toName?: string | null;
  subject: string;
  html: string;
  text: string;
};

/** "s***@example.com" — enough to recognise a recipient in a log, not to harvest it. */
export function maskEmail(address: string): string {
  const [local, domain] = address.split('@');
  if (!domain) return '***';
  return `${local.slice(0, 1)}***@${domain}`;
}

/**
 * Hands one rendered message to the configured provider. This is the only place
 * an email leaves the application, so the safe-test redirection lives here: it is
 * applied to every message — immediate, queued, retried or scheduled — before
 * any provider is called.
 *
 * It throws an EmailDeliveryError on any failure; NotificationsService owns
 * retries. Nothing here logs a subject, a body, a token or a secret.
 */
@Injectable()
export class EmailTransport {
  private readonly logger = new Logger(EmailTransport.name);

  constructor(private readonly gmail: GmailClient) {}

  /**
   * Returns the id the provider gave the message (null when it gives none): for
   * Gmail, the id of the message in the academy account's Sent folder.
   * "Accepted" is all this call can know — delivered or bounced is the
   * provider's to report.
   */
  async send(original: EmailMessage): Promise<string | null> {
    const config = emailConfig();
    if (!config.configured) {
      throw new EmailDeliveryError(
        `Email is not configured: ${config.problem}`,
        true,
      );
    }

    // Exactly one plain address reaches the To header — never a list, a display
    // name or anything a header could be built from. The outbox checks this when
    // queueing; this is the last check, for every caller.
    if (!isEmailAddress(original.to)) {
      throw new EmailDeliveryError(
        `Recipient address is not valid: ${original.to}`,
        true,
      );
    }

    // Safe-testing switch: the real recipient is replaced before anything is sent,
    // and named only in the subject and a diagnostic header of the test copy.
    const redirected = config.redirectAllTo !== null;
    const message: EmailMessage = redirected
      ? {
          ...original,
          to: config.redirectAllTo!,
          toName: null,
          subject: `[TEST → ${original.to}] ${original.subject}`,
        }
      : original;

    if (config.provider === 'log') {
      this.logger.log(`[log provider] email to ${maskEmail(message.to)}`);
      return null;
    }

    // provider === 'gmail' (configured, so every credential is present).
    const raw = toGmailRaw(
      buildMimeMessage({
        from: config.sender!,
        fromName: config.fromName,
        to: message.to,
        toName: message.toName,
        subject: message.subject,
        html: message.html,
        text: message.text,
        headers: redirected
          ? { 'X-Daradjat-Test-Original-Recipient': original.to }
          : undefined,
      }),
    );
    return this.gmail.send(config.gmail!, config.sender!, raw);
  }
}
