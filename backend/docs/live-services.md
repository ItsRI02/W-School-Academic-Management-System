# Live CAPTCHA and automatic Gmail delivery

## Choose the environment

| Mode | Turnstile | Email | Intended use |
|---|---|---|---|
| Local preview | Official dummy keys | Text files in `private-registration/mail-preview` | Offline-style UI exercises (Cloudflare still needs network access) |
| Local live development | Real development widget for `localhost` | Gmail API | Test with your own mailbox and fictional applicants |
| Public deployment | Separate real widget for the public hostname | Gmail API | HTTPS only; complete release gates first |

Never share or commit OAuth client secrets, refresh tokens, Turnstile secret keys, `.env`, private CVs or email previews. Dummy keys are not bot protection. Real CAPTCHA validation occurs on the server via Siteverify, and requires the expected hostname and action `registration`.

## 1. Configure Cloudflare Turnstile

1. Sign in to <https://dash.cloudflare.com/> and open Turnstile. Add a widget named `W School Local` with Managed mode and hostname `localhost`. Use a separate widget with your public domain for deployment; do not allow localhost on that widget. If you browse using `127.0.0.1`, use that exact hostname in both the widget and `APP_PUBLIC_URL` instead (if supported by the widget).
2. Copy the site key and secret key into your existing `backend/.env`. The site key is public; the secret is server-only.
3. Keep the two hostnames consistent: browse using `http://localhost:3000`, set `APP_PUBLIC_URL=http://localhost:3000`, allow `localhost` on the local widget. The frontend obtains the site key from `/registration/options`.

Cloudflare reference: [Getting started](https://developers.cloudflare.com/turnstile/get-started/), [Hostname management](https://developers.cloudflare.com/turnstile/additional-configuration/hostname-management/), [Testing](https://developers.cloudflare.com/turnstile/troubleshooting/testing/).

## 2. Authorize Gmail once

Use a dedicated W School Gmail account, with two-step verification. You do not need its password in the app.

1. Open <https://console.cloud.google.com/> and create a project named W School Email. Enable Gmail API.
2. Under Google Auth Platform, set Branding and Audience (External for an ordinary Gmail account), add your authorized Gmail account as a test user while testing, configure Data access for `https://www.googleapis.com/auth/gmail.send`, `openid`, and `email` (userinfo.email), and create an OAuth client of type **Desktop app**.
3. Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to `backend/.env`.
4. From `backend`, run `npm run gmail:authorize`. Open the URL printed in your terminal, sign in with the dedicated account, and grant the requested permissions. Copy the printed `GMAIL_SENDER_EMAIL` and `GMAIL_REFRESH_TOKEN` into `.env`. Never paste those secrets into chat or screenshots. Clear the terminal when done.
5. The existing transport uses OAuth refresh tokens to obtain access tokens automatically. External apps in Testing generally receive refresh tokens that expire after seven days with Gmail scopes. For ongoing deployment, use the appropriate Google publishing status and complete any applicable consent/verification requirements. Reauthorize when a token expires or is revoked.

References: [Google OAuth 2.0](https://developers.google.com/identity/protocols/oauth2/), [Gmail auth troubleshooting](https://developers.google.com/workspace/gmail/api/troubleshoot-authentication-authorization), [OpenID Connect UserInfo](https://developers.google.com/identity/openid-connect/reference). The sender identity is checked before sending; Phase 7 adds UserInfo fallback when a refreshed access token does not have a new ID token. No mailbox read scope is needed.

## 3. Set real local mode

Edit your existing `.env`; do not overwrite database/JWT variables. Replace all dummy values with your own provider values. Ensure each variable appears only once.

```dotenv
NODE_ENV=development
HOST=127.0.0.1
TRUST_PROXY_HOPS=0
APP_PUBLIC_URL=http://localhost:3000
FRONTEND_ORIGIN=http://localhost:3000
ACADEMY_TIMEZONE=Europe/Warsaw
TURNSTILE_SITE_KEY=<real-local-widget-site-key>
TURNSTILE_SECRET_KEY=<real-local-widget-secret-key>
REGISTRATION_EMAIL_MODE=gmail
EMAIL_PROVIDER=gmail
GOOGLE_CLIENT_ID=<desktop-oauth-client-id>
GOOGLE_CLIENT_SECRET=<desktop-oauth-client-secret>
GMAIL_REFRESH_TOKEN=<authorized-refresh-token>
GMAIL_SENDER_EMAIL=<authorized-gmail-address>
EMAIL_FROM_NAME=W School
EMAIL_REDIRECT_ALL_TO=
```

The redirection variable must be empty for registration: sending verification links or temporary credentials to the wrong mailbox is unsafe. **Use an isolated database with fictional records before enabling real mail.** The same Gmail transport also handles queued weekly-report emails; a restored production database may contain real addresses and pending notifications. `BACKGROUND_JOBS_ENABLED=false` disables scheduled background jobs during an isolated local exercise; do not change production scheduling without review. A localhost link works only on the computer running the application. Applicants on other devices need a reachable deployed URL.

## 4. Verify actual delivery

From `backend` (restart the server after changing `.env`):

```powershell
npm run release:check
npm run gmail:test
npm run start:dev
```

`release:check` validates configuration, not the live external services. It exits nonzero for preview/test keys or missing Poppler. `gmail:test` explicitly sends one non-sensitive message **only to the authorized sender address**. Check Inbox/Spam and Sent. Gmail acceptance does not guarantee inbox delivery. Then open `http://localhost:3000/signup.html`, submit a fictional applicant using an inbox you control, complete the real Turnstile challenge, verify the received email, and approve the request. The welcome email should arrive automatically; change the 24-hour temporary password on first login. Verify denial with another fictional request. Do not share verification links or passwords. A failed verification email can be retried after the cooldown; a failed/expired activation email can be regenerated by authorized staff (invalidates older credentials). Registration email delivery happens during the corresponding request, not in an infinite retry loop. Denial/confirmation delivery is best-effort; do not claim a message arrived merely because the application was saved.

## 5. Production configuration

Use `NODE_ENV=production`, `APP_PUBLIC_URL=https://<your-real-domain>`, the same origin in `FRONTEND_ORIGIN`, production Turnstile keys restricted to that hostname, real Gmail credentials, and no redirect. Configure `HOST` and `TRUST_PROXY_HOPS` for your actual reverse proxy; never blindly trust forwarded headers. Use HTTPS with secure cookies. Store secrets in a managed secret store, configure persistent private CV storage and backups, and complete malware scanning, rate-limit and privacy/retention review before accepting real applications. `APP_PUBLIC_URL` should be the origin, not a subdirectory. Do not deploy test keys or local preview mode.

## Troubleshooting

| Symptom | Check |
|---|---|
| Signup unavailable (503) | Both CAPTCHA keys, email mode, valid Gmail configuration, exact public URL; `npm run release:check` |
| CAPTCHA never loads | Browser access to challenges.cloudflare.com, content blockers, widget site key and hostname |
| CAPTCHA rejected | Expired/used token, matching site/secret pair, hostname and `registration` action; refresh the challenge |
| Gmail test fails | OAuth client, sender, refresh token, granted scopes, Gmail API enabled, expired/revoked authorization |
| Request exists but no email | Check delivery status, spam and Sent; use supported resend/reissue controls; don't create duplicate users |
