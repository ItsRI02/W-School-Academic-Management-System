/**
 * One-time authorization of the academy Gmail account.
 *
 *   npm run gmail:authorize
 *
 * Reads GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (from the environment or .env),
 * prints a Google sign-in link, waits on this machine for Google to send the
 * browser back, and prints the refresh token and the address it belongs to — the
 * values of GMAIL_REFRESH_TOKEN and GMAIL_SENDER_EMAIL.
 *
 * It asks for gmail.send (send only: no reading of the mailbox) plus "openid
 * email", which lets the server confirm which account the token belongs to. It
 * writes nothing to disk and sends no email. Run it on your own computer, sign in
 * with the academy account, and copy the token straight into the secret store
 * (Railway variables, or your local .env which Git ignores).
 *
 * The redirect goes to http://127.0.0.1:<port>/oauth2callback. With a "Desktop
 * app" OAuth client Google accepts any loopback port, so nothing has to be
 * registered. GOOGLE_REDIRECT_URI overrides it (it must then be a loopback
 * http://127.0.0.1 or http://localhost address registered on the client).
 */
import 'dotenv/config';
import { auth } from '@googleapis/gmail';
import { createServer } from 'http';
import { randomBytes } from 'crypto';

import {
  emailFromIdToken,
  GMAIL_SCOPES,
} from '../src/notifications/gmail.client';

const DEFAULT_REDIRECT = 'http://127.0.0.1:53682/oauth2callback';
const TIMEOUT_MS = 5 * 60_000;

function fail(message: string): never {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

async function main() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    fail(
      'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set (in .env or the environment) — see docs/email-setup.md, step 2.',
    );
  }

  const redirect = new URL(
    process.env.GOOGLE_REDIRECT_URI?.trim() || DEFAULT_REDIRECT,
  );
  if (
    redirect.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost'].includes(redirect.hostname) ||
    !redirect.port
  ) {
    fail(
      `GOOGLE_REDIRECT_URI must be a loopback address with a port, such as ${DEFAULT_REDIRECT} — this script receives Google's answer on this machine.`,
    );
  }

  const oauth = new auth.OAuth2(clientId, clientSecret, redirect.toString());
  // Ties Google's answer to this run, so another page cannot inject a code.
  const state = randomBytes(16).toString('hex');
  const url = oauth.generateAuthUrl({
    access_type: 'offline', // a refresh token, not just a one-hour access token
    prompt: 'consent', // always return a refresh token, even on re-authorization
    scope: GMAIL_SCOPES,
    state,
    include_granted_scopes: false,
  });

  const code = await new Promise<string>((resolve) => {
    const server = createServer((req, res) => {
      const answer = new URL(req.url ?? '/', redirect);
      if (answer.pathname !== redirect.pathname) {
        res.writeHead(404).end();
        return;
      }
      const error = answer.searchParams.get('error');
      const received = answer.searchParams.get('code');
      const ok =
        !error && received && answer.searchParams.get('state') === state;
      res.writeHead(ok ? 200 : 400, {
        'Content-Type': 'text/html; charset=utf-8',
      });
      res.end(
        ok
          ? '<p>Authorization received. You can close this tab and return to the terminal.</p>'
          : `<p>Authorization failed: ${error ?? 'unexpected answer'}. Return to the terminal.</p>`,
      );
      server.close();
      if (!ok)
        fail(
          `Google did not authorize the account (${error ?? 'state mismatch'}).`,
        );
      resolve(received);
    });
    server.listen(Number(redirect.port), redirect.hostname, () => {
      console.log(
        '\n1. Open this address in a browser, and sign in with the ACADEMY Gmail account:\n',
      );
      console.log(url);
      console.log(
        `\n2. Accept the permissions. Waiting for Google on ${redirect.origin} …`,
      );
    });
    server.on('error', (error) =>
      fail(
        `Cannot listen on ${redirect.host}: ${error.message}. Set GOOGLE_REDIRECT_URI to another loopback port.`,
      ),
    );
    setTimeout(
      () => fail('No answer from Google within 5 minutes.'),
      TIMEOUT_MS,
    ).unref();
  });

  const { tokens } = await oauth.getToken(code);
  if (!tokens.refresh_token) {
    fail(
      'Google returned no refresh token. Remove this app from the account (myaccount.google.com → Security → Third-party access) and run the script again.',
    );
  }
  const granted = (tokens.scope ?? '').split(' ');
  if (!granted.includes(GMAIL_SCOPES[0])) {
    fail(
      'The "send email" permission was not granted. Run the script again and tick every permission.',
    );
  }
  const email = tokens.id_token ? emailFromIdToken(tokens.id_token) : null;
  if (!email)
    fail(
      'Google did not say which account was authorized. Run the script again.',
    );

  console.log(`\n3. Authorized: ${email}\n`);
  console.log(
    '   Put these two values in the secret store — Railway service variables, or your local .env',
  );
  console.log('   (never in a committed file, a chat or a screenshot):\n');
  console.log(`   GMAIL_SENDER_EMAIL=${email}`);
  console.log(`   GMAIL_REFRESH_TOKEN=${tokens.refresh_token}\n`);
  console.log(
    '   Then clear this terminal. To revoke: myaccount.google.com → Security → Third-party access.\n',
  );
  process.exit(0);
}

main().catch((error: unknown) =>
  fail(
    `Authorization failed: ${error instanceof Error ? error.message : String(error)}`,
  ),
);
