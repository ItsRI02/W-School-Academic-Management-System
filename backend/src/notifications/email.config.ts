/**
 * Email delivery settings, read from the environment — never from the database
 * and never sent to the browser.
 *
 * | Variable              | Default          | Meaning                                                        |
 * | --------------------- | ---------------- | -------------------------------------------------------------- |
 * | EMAIL_PROVIDER        | none             | "none", "log" or "gmail"                                       |
 * | GOOGLE_CLIENT_ID      | —                | OAuth client of the Google Cloud project (gmail)               |
 * | GOOGLE_CLIENT_SECRET  | —                | its secret (gmail)                                             |
 * | GMAIL_REFRESH_TOKEN   | —                | the academy account's authorization, from `npm run gmail:authorize` |
 * | GMAIL_SENDER_EMAIL    | —                | the academy Gmail address that token belongs to                |
 * | EMAIL_FROM_NAME       | Daradjat Academy | display name shown next to that address                        |
 * | EMAIL_MAX_ATTEMPTS    | 5                | delivery attempts before a message is marked FAILED            |
 * | APP_PUBLIC_URL        | —                | base URL of the platform, used for the link in each email      |
 * | EMAIL_REDIRECT_ALL_TO | —                | send EVERY email to this one address instead (safe testing)    |
 *
 * "gmail" sends through the Gmail API as one academy Gmail account, authorized
 * once with OAuth 2.0 (scope gmail.send). "log" writes one line per message
 * instead of sending (development); "none" sends nothing and marks messages
 * SKIPPED. Google credentials are read only here and only on the server.
 */
export type EmailProvider = 'none' | 'log' | 'gmail';

const PROVIDERS: EmailProvider[] = ['none', 'log', 'gmail'];
/** Providers this application used to support, and what replaced them. */
const RETIRED_PROVIDERS = ['resend', 'brevo'];

export type GmailCredentials = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

export type EmailConfig = {
  provider: EmailProvider;
  /** The address every email is sent from: the authorized academy Gmail account. */
  sender: string | null;
  fromName: string;
  maxAttempts: number;
  appUrl: string | null;
  /**
   * When set, every message goes to this address instead of its real recipient —
   * for trying real delivery without emailing a single teacher.
   */
  redirectAllTo: string | null;
  /** Present only when EMAIL_PROVIDER=gmail and all of it is set. Server-side only. */
  gmail: GmailCredentials | null;
  /** True when a message handed to the transport can actually be delivered (or logged). */
  configured: boolean;
  /** Why not, in words safe to show to SUPER_ADMIN — never a secret. */
  problem: string | null;
};

/** A deliberately plain check: one "@", something on both sides, a dot in the domain, no spaces. */
export function isEmailAddress(value: string): boolean {
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value);
}

const env = (name: string) => process.env[name]?.trim() || null;

function isPublicBaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export function emailConfig(): EmailConfig {
  const raw = (process.env.EMAIL_PROVIDER ?? '').trim().toLowerCase() || 'none';
  if (RETIRED_PROVIDERS.includes(raw)) {
    throw new Error(
      `EMAIL_PROVIDER "${raw}" is no longer supported — emails are sent through the Gmail API. ` +
        'Set EMAIL_PROVIDER=gmail with the Google OAuth variables (see docs/email-setup.md).',
    );
  }
  if (!PROVIDERS.includes(raw as EmailProvider)) {
    throw new Error(
      `Invalid EMAIL_PROVIDER "${raw}" — expected one of: ${PROVIDERS.join(', ')}.`,
    );
  }
  const provider = raw as EmailProvider;

  const attemptsRaw = env('EMAIL_MAX_ATTEMPTS');
  if (attemptsRaw && !/^[1-9]\d?$/.test(attemptsRaw)) {
    throw new Error(
      `Invalid EMAIL_MAX_ATTEMPTS "${attemptsRaw}" — expected a whole number from 1 to 99.`,
    );
  }

  // The safe-test switch is checked before anything can be sent: a malformed value
  // stops delivery outright rather than falling back to the real recipients.
  const redirectAllTo = env('EMAIL_REDIRECT_ALL_TO');
  if (redirectAllTo && !isEmailAddress(redirectAllTo)) {
    throw new Error(
      `Invalid EMAIL_REDIRECT_ALL_TO "${redirectAllTo}" — expected one email address. ` +
        'Nothing is sent until it is corrected or removed.',
    );
  }

  const sender = env('GMAIL_SENDER_EMAIL');
  if (sender && !isEmailAddress(sender)) {
    throw new Error(
      `Invalid GMAIL_SENDER_EMAIL "${sender}" — expected the bare address of the academy Gmail account, such as academy@gmail.com (the display name goes in EMAIL_FROM_NAME).`,
    );
  }

  // The base of the button in every email: a full http(s) address, so a typo cannot
  // produce a broken or relative link, and never one carrying a user or password.
  const appUrl = env('APP_PUBLIC_URL')?.replace(/\/+$/, '') || null;
  if (appUrl && !isPublicBaseUrl(appUrl)) {
    throw new Error(
      `Invalid APP_PUBLIC_URL "${appUrl}" — expected the address of the platform, such as https://academy.example.com.`,
    );
  }

  const clientId = env('GOOGLE_CLIENT_ID');
  const clientSecret = env('GOOGLE_CLIENT_SECRET');
  const refreshToken = env('GMAIL_REFRESH_TOKEN');

  let problem: string | null = null;
  if (provider === 'none') {
    problem = 'EMAIL_PROVIDER is not set';
  } else if (provider === 'gmail') {
    const missing = [
      ['GOOGLE_CLIENT_ID', clientId],
      ['GOOGLE_CLIENT_SECRET', clientSecret],
      ['GMAIL_REFRESH_TOKEN', refreshToken],
      ['GMAIL_SENDER_EMAIL', sender],
    ]
      .filter(([, value]) => !value)
      .map(([name]) => name);
    if (missing.length > 0) {
      problem = `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set`;
    }
  }

  return {
    provider,
    sender,
    fromName: env('EMAIL_FROM_NAME') ?? 'Daradjat Academy',
    maxAttempts: attemptsRaw ? Number(attemptsRaw) : 5,
    appUrl,
    redirectAllTo,
    gmail:
      provider === 'gmail' && clientId && clientSecret && refreshToken
        ? { clientId, clientSecret, refreshToken }
        : null,
    configured: problem === null,
    problem,
  };
}
