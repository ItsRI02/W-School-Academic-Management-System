# Email delivery — Gmail API setup

The application sends its emails — the Monday 09:00 weekly-report reminder and
the notices listed in [weekly-reports.md](weekly-reports.md) — through the
**Gmail API**, as **one academy Gmail account**. Until that account is
connected, **no email is sent**: each message is recorded as *skipped — email is
not configured*, and everything else in the application works normally.

There is no password involved and nothing in the Google account's security has
to be weakened: the account is connected once with OAuth 2.0, with the
permission to **send email only** (it cannot read the mailbox).

Nothing in this guide has been run against a real Google account yet — that is
for you to do, with step 5 first.

## Overview

| Step | Where | Result |
| --- | --- | --- |
| 1 | Google account | a dedicated academy Gmail address (for example `daradjat.academy@gmail.com`) |
| 2 | Google Cloud Console | a project with the Gmail API, a consent screen and an OAuth client |
| 3 | your computer | `npm run gmail:authorize` → the refresh token |
| 4 | `.env` locally, Railway variables in production | the six variables below |
| 5 | Super Admin → Weekly reports → Email | a test email, in test mode, before any teacher is emailed |

## 1. The academy Gmail account

Use one account kept for the academy, not a person's own mailbox. Every email
the application sends comes **from** this address, and replies and bounce
notices arrive in its inbox.

Turn on 2-Step Verification on it, as for any important account. Nothing in this
setup needs an "app password" or "less secure apps".

A regular Gmail account can send roughly **500 emails a day** (Google's published
limit — Google Workspace accounts have higher limits). A weekly reminder per
teacher plus a few notices per submitted report is far below that.

## 2. Google Cloud Console

Sign in to https://console.cloud.google.com — with the academy account, or with
an administrator's account (the project does not have to belong to the account
that sends).

1. **Create a project.** Project selector (top bar) → *New project* → name it,
   for example `daradjat-academy-email` → *Create*, then select it.
2. **Enable the Gmail API.** *APIs & Services → Library* → search *Gmail API* →
   *Enable*.
3. **Configure the OAuth consent screen.** *APIs & Services → OAuth consent
   screen* (in newer consoles: *Google Auth Platform → Branding / Audience /
   Data access*):
   - User type / audience: **External** (a regular Gmail account is not part of
     a Google Workspace organization).
   - App name: `Daradjat Academy`; user support email and developer contact:
     the academy address.
   - Scopes / *Data access*: add `.../auth/gmail.send`, `openid` and
     `.../auth/userinfo.email`. `gmail.send` is a *sensitive* scope: "send email
     on your behalf" — nothing else.
   - **Publishing status: set it to "In production"** (*Audience → Publish
     app*). While the status is *Testing*, Google makes refresh tokens expire
     after **7 days**, and emails would stop a week later. An app in production
     that has not been through Google's verification still works for its own
     account: during step 3 Google shows "Google hasn't verified this app";
     choose *Advanced → Go to Daradjat Academy (unsafe)*. That warning is about
     this app not having been reviewed by Google, not about the account; you
     do not need Google's verification to send from your own account.
4. **Create the OAuth client.** *APIs & Services → Credentials → Create
   credentials → OAuth client ID*:
   - Application type: **Desktop app**. With a desktop client Google accepts
     the local address the authorization script listens on, so no redirect URI
     has to be registered.
   - Name: `daradjat-email`.
   - Copy the **Client ID** and **Client secret**. The secret is shown in the
     console again later if needed; treat it as a password.

## 3. Authorize the academy account (once)

On your own computer, in `backend/`:

1. Put the two values from step 2 in your local `.env` (Git ignores it):

   ```
   GOOGLE_CLIENT_ID=<the client id>
   GOOGLE_CLIENT_SECRET=<the client secret>
   ```

2. Run:

   ```
   npm run gmail:authorize
   ```

3. It prints a Google address. Open it in a browser, **sign in with the academy
   Gmail account**, and accept the permissions (send email, see your email
   address). If Google shows "hasn't verified this app", continue through
   *Advanced*.
4. The browser is sent back to `http://127.0.0.1:53682/oauth2callback` on your
   machine and the terminal prints:

   ```
   Authorized: daradjat.academy@gmail.com

   GMAIL_SENDER_EMAIL=daradjat.academy@gmail.com
   GMAIL_REFRESH_TOKEN=1//…
   ```

5. Copy those two lines into your local `.env` (for local testing) and/or into
   Railway's variables (step 4) — then clear the terminal. Do not paste the
   token anywhere else: not in a chat, an email, a commit or a screenshot.

The script asks only for `gmail.send` plus `openid email` (which lets the server
confirm which account the token belongs to). It sends no email and writes
nothing to disk. If port 53682 is busy, set `GOOGLE_REDIRECT_URI` to another
loopback address such as `http://127.0.0.1:53700/oauth2callback`.

The refresh token keeps working until it is revoked — the server turns it into
short-lived access tokens itself; nobody signs in again per email. It stops
working if:
- the account removes the app (*myaccount.google.com → Security → Third-party
  access*), or its password is changed in some cases;
- the consent screen is back in *Testing* (7-day expiry);
- the token has not been used for six months;
- more than 100 tokens are created for the same account and client (the oldest
  is dropped) — only an issue if the script is run that many times.

When it stops working, emails fail with *"Gmail authorization was revoked or has
expired (invalid_grant)"*: run `npm run gmail:authorize` again and replace
`GMAIL_REFRESH_TOKEN`.

## 4. Configuration

These are the exact names the code reads (`src/notifications/email.config.ts`).

### For Gmail

| Variable | Example (placeholder) | Notes |
| --- | --- | --- |
| `EMAIL_PROVIDER` | `gmail` | `none` (default — nothing is sent), `log` (development: one log line per email), `gmail` |
| `GOOGLE_CLIENT_ID` | `1234-abc.apps.googleusercontent.com` | from step 2 |
| `GOOGLE_CLIENT_SECRET` | `GOCSPX-…` | from step 2 — a secret |
| `GMAIL_REFRESH_TOKEN` | `1//0g…` | from step 3 — a secret |
| `GMAIL_SENDER_EMAIL` | `daradjat.academy@gmail.com` | from step 3 — the account the token belongs to |
| `APP_PUBLIC_URL` | `https://your-app.up.railway.app` | address of the platform, for the button in each email |

### Optional

| Variable | Default | Notes |
| --- | --- | --- |
| `EMAIL_FROM_NAME` | `Daradjat Academy` | the name shown next to the academy address |
| `EMAIL_REDIRECT_ALL_TO` | *(unset)* | **test mode** — see step 5 |
| `EMAIL_MAX_ATTEMPTS` | `5` | attempts for a temporary failure before it is parked as failed |
| `GOOGLE_REDIRECT_URI` | `http://127.0.0.1:53682/oauth2callback` | used only by `npm run gmail:authorize` |
| `ACADEMY_TIMEZONE` | `Africa/Algiers` | zone of "Monday 09:00" and "end of Tuesday" |
| `WEEKLY_REPORT_REMINDER_TIME` | `09:00` | time of the Monday reminder |

The weekly schedule needs nothing: by default the reminder goes out every Monday
at 09:00 academy time and reports stay open until Tuesday ends.

**The sender cannot be chosen freely.** Every email is sent as the account the
refresh token belongs to. Before the first email, the server asks Google which
account that is; if it is not `GMAIL_SENDER_EMAIL`, nothing is sent and the
error says *"GMAIL_REFRESH_TOKEN belongs to x@gmail.com, but GMAIL_SENDER_EMAIL is
y@gmail.com"*.

`APP_PUBLIC_URL` is what the button in each email opens; the reminder's button
opens `<APP_PUBLIC_URL>/pages/teacher.html#weekly-report`. Without it emails are
still sent, without a button. It must be a full `https://` (or `http://`) address
with no user, password, query or `#`: anything else stops all email with
*Invalid APP_PUBLIC_URL*, shown on the Super Admin card.

### Locally

Put the variables in `backend/.env` (ignored by Git). Start with
`EMAIL_PROVIDER=log` if you only want to watch what would be sent; switch to
`gmail` with `EMAIL_REDIRECT_ALL_TO` set when you want real delivery to yourself.

With `EMAIL_PROVIDER=gmail` in `.env`, a locally running server (`npm run
start:dev`) is a real sender: its background worker sends the Monday reminders
and every queued email for the teachers in your **local** database. Keep
`EMAIL_REDIRECT_ALL_TO` set locally — above all if that database was restored
from a production backup — so nothing can reach a teacher from your machine.

### On Railway

1. Open the project at https://railway.com → the **backend service** (not the
   database).
2. **Variables** → *New Variable* for each one, or *Raw Editor* to paste
   `NAME=value` lines.
3. Deploy. Railway stores the values encrypted and gives them only to the
   running service; they never enter the Git repository or the browser.

The application talks to Google over HTTPS only (no SMTP), so it works on every
Railway plan.

## 5. Test safely before any teacher is emailed

1. **Set test mode first:** `EMAIL_REDIRECT_ALL_TO=<your own address>`, together
   with the variables of step 4.
   - Every email — immediate, queued, retried or scheduled — then goes to that
     address. The redirection happens on the server, before Gmail is called;
     the teacher is never an addressee.
   - The intended recipient appears only in the subject
     (`[TEST → teacher@example.com] …`) and in an `X-Daradjat-Test-Original-Recipient`
     header of the test copy.
   - If the value is not a valid address, **nothing is sent** (the error names
     the variable) — it never falls back to the real recipients.
2. Sign in as Super Admin → **التقارير الأسبوعية / Weekly reports** →
   **البريد الإلكتروني والرزنامة / Email & calendar**. The Email card should say
   *Configured*, show *Gmail API* and the academy address, and show the yellow
   *Test mode is on* notice.
3. **Send a test email** to your address from that card. You get either *Gmail
   accepted the message* with the Gmail message id, or the reason it was refused
   (see Troubleshooting).
4. Exercise the real flow — submit a report as a teacher, or let Monday 09:00
   pass. Every email arrives at your address. Check the Arabic text, the
   deadline, and that the button opens the right page.
5. **Go live:** remove `EMAIL_REDIRECT_ALL_TO` and restart / redeploy.
   - An email sent in test mode counts as sent: this week's reminders that
     already went to your address are **not** sent again to the teachers. Go
     live before Monday 09:00 (e.g. on the weekend) for the first real reminder
     to reach everyone.
   - In *Latest messages accepted by Gmail*, a message sent in test mode keeps
     a *Test mode: sent to …* line, so it never reads as received by the teacher.

The automated tests cannot send an email: `test/env-setup.ts` blanks every
email variable from `.env` before any test runs (so even with the real
credentials in `.env`, email starts switched off), and the tests that exercise
Gmail set fake credentials and replace the Gmail client.

## 6. Following what was sent

| Where | What it tells you |
| --- | --- |
| Super Admin → Weekly reports → Email & calendar → *Latest messages accepted by Gmail* | each sent message: type, recipient, time, Gmail message id |
| Same card → *Undelivered messages* | failed (with the reason and attempts), waiting for a retry, or skipped (no address, invalid address, already submitted, not configured) |
| The academy account's **Sent** folder | every email exactly as sent |
| The academy account's **inbox** | bounce notices ("Address not found") and teachers' replies |
| Railway → service → *Logs* | one line per attempt: type, outbox id, masked recipient, reason on failure — never a token, subject or body |

**Retries.** Temporary failures — Gmail rate limits, Google server errors,
network problems — are retried after 1, 5, 15, 60 and 180 minutes, up to
`EMAIL_MAX_ATTEMPTS`. When Gmail says *"Retry after <time>"* (its sending
limit), the next attempt waits until that time; the daily sending limit waits at
least two hours. Requests to Google time out after 20 seconds, so a hung
connection never stalls the queue. Permanent
failures — revoked authorization, wrong client secret, missing permission,
Gmail API not enabled, an address Gmail rejects, a sender mismatch — are not
retried: the message is marked failed at once with the reason. Once fixed,
**Retry failed emails** on the card puts them back in the queue. A reminder is
never queued twice for the same teacher and week, whatever is retried or
restarted, and test mode is applied again at every attempt.

A *before the deadline* reminder that has still not gone out when Tuesday ends
(Gmail down, a sending limit, or a retry pressed later) is dropped — marked
skipped with *"The deadline has passed"* — rather than sent late; the overdue
reminder of Wednesday 09:00 takes over. A reminder is also skipped, at send
time, if the teacher has submitted in the meantime.

*Accepted by Gmail* means Gmail took the message for delivery — not that it
reached the inbox. The application cannot see delivery or bounces; they show in
the academy account (Sent folder, bounce notices in the inbox).

Delivery is *at least once*, not exactly once. Gmail's API has no idempotency
key, so a teacher can get the same email twice in two rare cases: Gmail accepts
it but the answer never reaches the server (a dropped connection at that exact
moment), and the retry sends it again; or the server stops — a crash or a
redeploy — between Gmail accepting it and the outbox recording it, and the
message is requeued 10 minutes later.

## 7. Troubleshooting

| Message / symptom | Cause | Fix |
| --- | --- | --- |
| *EMAIL_PROVIDER is not set* | provider not chosen | `EMAIL_PROVIDER=gmail` |
| *GOOGLE_CLIENT_ID, … are not set* | variables missing or misspelled | add the ones named |
| *EMAIL_PROVIDER "resend" / "brevo" is no longer supported* | old configuration | switch to the Gmail variables |
| *Gmail authorization was revoked or has expired (invalid_grant)* | the app was removed from the account, the consent screen is in *Testing* (7 days), or the token is unused for 6 months | publish the consent screen; run `npm run gmail:authorize` again; replace `GMAIL_REFRESH_TOKEN` |
| *Google rejected the OAuth client (invalid_client)* | wrong client id/secret, or the token was issued for another client | check both values; re-authorize with this client |
| *GMAIL_REFRESH_TOKEN belongs to x, but GMAIL_SENDER_EMAIL is y* | the token is for another account | set `GMAIL_SENDER_EMAIL` to the authorized account, or re-authorize with the right account |
| *…issued without the "openid email" permissions* | token from another tool | run `npm run gmail:authorize` to get a new one |
| *…lacks the gmail.send permission* | the send permission was unticked at consent | re-authorize and accept every permission |
| *The Gmail API is not enabled…* | step 2.2 skipped | enable the Gmail API in the project |
| *Gmail rejected the message (400) — usually an invalid recipient* | a malformed teacher address | correct it in the teacher's account; then retry |
| *Gmail rate limit reached* / *daily sending limit* | too many emails in a short time / in a day | nothing — retried automatically, at the time Gmail names |
| *Invalid EMAIL_REDIRECT_ALL_TO* / *Invalid GMAIL_SENDER_EMAIL* / *Invalid APP_PUBLIC_URL* | a malformed value | correct it; **nothing is sent** until then |
| *The deadline has passed — a "before the deadline" reminder…* (skipped) | the reminder could not go out before Tuesday ended | nothing — the overdue reminder follows on Wednesday |
| Accepted by Gmail, but not received | spam folder, or a bounce | check the academy inbox for a bounce; ask the teacher to mark the sender "not spam" once |
| Email without a button, or a button to a wrong page | `APP_PUBLIC_URL` missing or wrong | set it to the address teachers actually use |
| `npm run gmail:authorize`: *Cannot listen on …* | port in use | set `GOOGLE_REDIRECT_URI` to another `http://127.0.0.1:<port>/oauth2callback` |
| `npm run gmail:authorize`: *redirect_uri_mismatch* | a *Web application* client was created | create a **Desktop app** client, or register the exact `GOOGLE_REDIRECT_URI` on the web client |

## 8. Never commit

- `GOOGLE_CLIENT_SECRET` and `GMAIL_REFRESH_TOKEN` — together they can send
  email as the academy. If either leaks: remove the app's access from the
  account (*Third-party access*), reset the client secret in the console, and
  re-authorize.
- `.env` (already ignored by Git; `.env.example` holds placeholders only).
- `JWT_SECRET`, `DATABASE_URL`, `SEED_ADMIN_PASSWORD`.
- Terminal output, logs or screenshots that show a token.
