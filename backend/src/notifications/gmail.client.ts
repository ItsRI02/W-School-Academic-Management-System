import { Injectable } from '@nestjs/common';
import { auth, gmail } from '@googleapis/gmail';
import { createHash } from 'crypto';

import { GmailCredentials } from './email.config';
import { classifyGmailError, EmailDeliveryError } from './email.errors';

const REQUEST_TIMEOUT_MS = 20_000;

/** The scopes `npm run gmail:authorize` asks for: sending, plus who is signing in. */
export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'openid',
  'email',
];

type OAuthClient = InstanceType<typeof auth.OAuth2>;

/** The email claim of an ID token. It comes straight from Google's token endpoint over TLS. */
export function emailFromIdToken(idToken: string): string | null {
  try {
    const payload = JSON.parse(
      Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as { email?: string; email_verified?: boolean };
    return payload.email && payload.email_verified !== false
      ? payload.email.toLowerCase()
      : null;
  } catch {
    return null;
  }
}

/**
 * The Gmail API, as the one academy account authorized with OAuth 2.0.
 *
 * The refresh token is exchanged for short-lived access tokens by Google's own
 * client library, as needed — nobody signs in per email. Before the first send
 * the account behind the token is checked against GMAIL_SENDER_EMAIL: a token of
 * another account would otherwise send as that account, under the wrong name.
 *
 * This is the only class that talks to Google, and the seam tests replace.
 */
@Injectable()
export class GmailClient {
  private session: {
    key: string;
    oauth: OAuthClient;
    verifiedSender: string | null;
  } | null = null;

  private sessionFor(credentials: GmailCredentials, sender: string) {
    // A new token, client or sender (after a redeploy with new values) starts afresh.
    const key = createHash('sha256')
      .update(
        `${credentials.clientId}\n${credentials.clientSecret}\n${credentials.refreshToken}\n${sender.toLowerCase()}`,
      )
      .digest('hex');
    if (this.session?.key !== key) {
      const oauth = new auth.OAuth2({
        clientId: credentials.clientId,
        clientSecret: credentials.clientSecret,
        // Token refreshes get the same bound as sends: one hung connection to
        // Google must not stall the background worker, and every reminder with it.
        transporterOptions: { timeout: REQUEST_TIMEOUT_MS },
      });
      oauth.setCredentials({ refresh_token: credentials.refreshToken });
      this.session = { key, oauth, verifiedSender: null };
    }
    return this.session;
  }

  /**
   * Confirms the authorized account is GMAIL_SENDER_EMAIL, once per configuration.
   * Throws a permanent EmailDeliveryError naming the mismatch otherwise.
   */
  async verifySender(
    credentials: GmailCredentials,
    sender: string,
  ): Promise<string> {
    const session = this.sessionFor(credentials, sender);
    if (session.verifiedSender) return session.verifiedSender;

    try {
      await session.oauth.getAccessToken();
    } catch (error) {
      throw classifyGmailError(error);
    }
    const idToken = session.oauth.credentials.id_token;
    const authorized = idToken ? emailFromIdToken(idToken) : null;
    if (!authorized) {
      throw new EmailDeliveryError(
        'Cannot tell which Gmail account GMAIL_REFRESH_TOKEN belongs to: it was issued without the "openid email" permissions. Run "npm run gmail:authorize" again to get a new token.',
        true,
      );
    }
    if (authorized !== sender.toLowerCase()) {
      throw new EmailDeliveryError(
        `GMAIL_REFRESH_TOKEN belongs to ${authorized}, but GMAIL_SENDER_EMAIL is ${sender}. Set GMAIL_SENDER_EMAIL=${authorized}, or authorize the right account with "npm run gmail:authorize".`,
        true,
      );
    }
    session.verifiedSender = authorized;
    return authorized;
  }

  /** Sends one base64url-encoded RFC 5322 message; returns Gmail's message id. */
  async send(
    credentials: GmailCredentials,
    sender: string,
    raw: string,
  ): Promise<string | null> {
    await this.verifySender(credentials, sender);
    const session = this.sessionFor(credentials, sender);
    try {
      const response = await gmail({
        version: 'v1',
        auth: session.oauth,
      }).users.messages.send(
        { userId: 'me', requestBody: { raw } },
        { timeout: REQUEST_TIMEOUT_MS, retry: false },
      );
      return response.data.id ?? null;
    } catch (error) {
      throw classifyGmailError(error);
    }
  }
}
