/**
 * A delivery failure the outbox understands: `permanent` failures are not worth
 * retrying (a revoked authorization, a rejected recipient, a missing scope) and go
 * straight to FAILED; temporary ones (rate limits, network, Google 5xx) are
 * retried on the outbox's backoff. `retryAfterMinutes` stretches that backoff when
 * waiting a few minutes cannot help (a daily sending limit).
 *
 * Messages are written for SUPER_ADMIN: what happened and what to do. They never
 * contain a token, a secret or the content of an email.
 */
export class EmailDeliveryError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
    readonly retryAfterMinutes?: number,
  ) {
    super(message);
    this.name = 'EmailDeliveryError';
  }
}

type GoogleErrorShape = {
  code?: string | number;
  status?: number;
  name?: string;
  message?: string;
  response?: {
    status?: number;
    data?: {
      // OAuth token endpoint
      error?:
        | string
        | {
            code?: number;
            message?: string;
            status?: string;
            errors?: { reason?: string; message?: string }[];
            details?: { reason?: string }[];
          };
      error_description?: string;
    };
  };
};

const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ECONNABORTED',
  'UND_ERR_CONNECT_TIMEOUT',
]);

const RATE_LIMIT_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'quotaExceeded',
  'RATE_LIMIT_EXCEEDED',
]);

/**
 * Minutes until the instant in Gmail's "Retry after 2026-10-15T20:00:00.000Z",
 * at least 1 and at most a day; undefined when the text names none.
 */
export function retryAfterMinutes(
  detail: string,
  now: number = Date.now(),
): number | undefined {
  const match = /retry after (\d{4}-\d{2}-\d{2}T[\d:.]+Z)/i.exec(detail);
  const at = match ? Date.parse(match[1]) : NaN;
  if (Number.isNaN(at)) return undefined;
  return Math.min(24 * 60, Math.max(1, Math.ceil((at - now) / 60_000)));
}

/** Turns whatever the Google client threw into an EmailDeliveryError. */
export function classifyGmailError(error: unknown): EmailDeliveryError {
  if (error instanceof EmailDeliveryError) return error;

  const e = (error ?? {}) as GoogleErrorShape;
  const status =
    e.response?.status ?? (typeof e.status === 'number' ? e.status : undefined);
  const data = e.response?.data;

  // ---- the OAuth token endpoint (refreshing the access token) ----
  if (typeof data?.error === 'string') {
    const code = data.error;
    if (code === 'invalid_grant') {
      return new EmailDeliveryError(
        'Gmail authorization was revoked or has expired (invalid_grant). Run "npm run gmail:authorize" again with the academy account and replace GMAIL_REFRESH_TOKEN.',
        true,
      );
    }
    if (code === 'invalid_client' || code === 'unauthorized_client') {
      return new EmailDeliveryError(
        `Google rejected the OAuth client (${code}). Check GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, and that GMAIL_REFRESH_TOKEN was issued for this same client.`,
        true,
      );
    }
    return new EmailDeliveryError(
      `Google refused to refresh the Gmail authorization (${code}${data.error_description ? `: ${data.error_description}` : ''}).`,
      !(status === undefined || status === 429 || status >= 500),
    );
  }

  // ---- the Gmail API ----
  const apiError = typeof data?.error === 'object' ? data.error : undefined;
  const reasons = [
    ...(apiError?.errors ?? []).map((x) => x.reason),
    ...(apiError?.details ?? []).map((x) => x.reason),
    apiError?.status,
  ].filter((x): x is string => !!x);
  const detail = (apiError?.message ?? e.message ?? '').slice(0, 300);

  // Checked before the generic 429: a daily limit must wait hours, not minutes.
  const retryAt = retryAfterMinutes(detail);
  if (
    reasons.includes('dailyLimitExceeded') ||
    /daily (user )?(sending )?limit/i.test(detail)
  ) {
    return new EmailDeliveryError(
      'The Gmail account reached its daily sending limit — will retry in a few hours.',
      false,
      Math.max(120, retryAt ?? 0),
    );
  }
  if (status === 429 || reasons.some((r) => RATE_LIMIT_REASONS.has(r))) {
    // Gmail's mailbox sending limit arrives as "User-rate limit exceeded. Retry
    // after <instant>": retrying before that instant only burns attempts.
    return new EmailDeliveryError(
      `Gmail rate limit reached — will retry later (${detail || status}).`,
      false,
      retryAt,
    );
  }
  if (status === 401) {
    return new EmailDeliveryError(
      'Gmail did not accept the authorization (401). Run "npm run gmail:authorize" again and replace GMAIL_REFRESH_TOKEN.',
      true,
    );
  }
  if (status === 403) {
    if (
      reasons.some((r) =>
        ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'].includes(
          r,
        ),
      )
    ) {
      return new EmailDeliveryError(
        'The Gmail authorization lacks the gmail.send permission. Run "npm run gmail:authorize" again and accept every requested permission.',
        true,
      );
    }
    if (
      reasons.some((r) =>
        ['accessNotConfigured', 'SERVICE_DISABLED'].includes(r),
      ) ||
      /has not been used|is disabled/i.test(detail)
    ) {
      return new EmailDeliveryError(
        'The Gmail API is not enabled in the Google Cloud project of GOOGLE_CLIENT_ID. Enable it in the Cloud Console (APIs & Services → Library → Gmail API).',
        true,
      );
    }
    return new EmailDeliveryError(
      `Gmail refused to send (403): ${detail}`,
      true,
    );
  }
  if (status === 400) {
    return new EmailDeliveryError(
      `Gmail rejected the message (400) — usually an invalid recipient address: ${detail}`,
      true,
    );
  }
  if (status !== undefined && status >= 500) {
    return new EmailDeliveryError(
      `Gmail is temporarily unavailable (${status}) — will retry.`,
      false,
    );
  }
  if (status !== undefined && status >= 400) {
    return new EmailDeliveryError(`Gmail answered ${status}: ${detail}`, true);
  }

  // ---- no HTTP answer at all ----
  if (
    (typeof e.code === 'string' && NETWORK_CODES.has(e.code)) ||
    e.name === 'AbortError' ||
    /timeout|socket hang up|network/i.test(e.message ?? '')
  ) {
    return new EmailDeliveryError(
      `Could not reach Gmail (${e.code ?? e.name ?? 'network error'}) — will retry.`,
      false,
    );
  }
  // Unknown: retried within EMAIL_MAX_ATTEMPTS rather than given up at once.
  return new EmailDeliveryError(
    `Email delivery failed: ${(e.message ?? String(error)).slice(0, 300)}`,
    false,
  );
}
