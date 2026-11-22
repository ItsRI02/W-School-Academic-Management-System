# Weekly teacher reports — configuration and operation

Every teacher submits one report per week for each group they teach: what was
done in the previous session and what is planned for the next one. Reports live
in the application's own PostgreSQL database and are read, reviewed, printed and
exported as PDF from the application itself. Email is the only outside service.

Nothing below is required for the feature to work inside the application. With
no email provider configured, reports are still written, submitted, reviewed
and listed; emails are recorded as *skipped* with the reason.

There is no Google Sheets integration: it was removed, and no Google credential
is read or needed. (Six unused `sheetSync*` columns and the `SheetSyncStatus`
type remain in the database from the earlier version; nothing reads or writes
them.)

## 1. The reporting calendar

| Variable | Default | Meaning |
| --- | --- | --- |
| `ACADEMY_TIMEZONE` | `Africa/Algiers` | IANA zone all wall-clock values below are in |
| `ACADEMY_WEEK_START_DAY` | `6` | first day of the academy week, 0 = Sunday … 6 = Saturday |
| `WEEKLY_REPORT_DEADLINE_DAY` | `2` | last day reports are due (2 = Tuesday) |
| `WEEKLY_REPORT_DEADLINE_TIME` | *(unset)* | cutoff on that day; unset = the end of that day |
| `WEEKLY_REPORT_REMINDER_DAYS_BEFORE` | `1` | comma-separated days before the deadline day to remind on, or `none` |
| `WEEKLY_REPORT_REMINDER_TIME` | `09:00` | time of day reminders are sent |
| `WEEKLY_REPORT_OVERDUE_REMINDER` | `true` | one more reminder after the deadline, plus a digest to reviewers |

With the defaults reports stay **open through the whole of Tuesday**. The cutoff
is the instant Tuesday ends in the academy's time zone (midnight between Tuesday
and Wednesday); the interface shows it as "Tuesday 23:59". A report submitted
before that instant is on time; one first submitted at or after it is accepted
and flagged **late**. Lateness is fixed by the first submission: a report sent
on time and later returned for correction stays on time when resubmitted.

The reminder goes out on **Monday at 09:00** (one day before the deadline day),
to teachers who have not submitted yet, once. One "overdue" reminder follows on
Wednesday at 09:00, with a digest of missing reports for the reviewers.

Set `WEEKLY_REPORT_DEADLINE_TIME` (for example `18:00`) only if the cutoff should
be earlier than the end of the deadline day.

A malformed value stops the application at the first use with a message naming
the variable — it never silently falls back to a default.

### Who owes a report

One report per **teaching assignment** (teacher + group + subject) per week, for
every assignment whose teacher, group, course term and course are all active. A
teacher with three groups writes three reports. To stop reports for a finished
group, deactivate the group (or its term or course).

## 2. Email

Emails are sent through the **Gmail API** as one academy Gmail account,
authorized once with OAuth 2.0 (send-only permission). Setting it up, testing
safely and troubleshooting are in **[email-setup.md](email-setup.md)**. In short:

| Variable | Default | Meaning |
| --- | --- | --- |
| `EMAIL_PROVIDER` | `none` | `none`, `log` or `gmail` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | the OAuth client of the Google Cloud project |
| `GMAIL_REFRESH_TOKEN` | — | the academy account's authorization (`npm run gmail:authorize`) |
| `GMAIL_SENDER_EMAIL` | — | that account's address; every email is sent from it |
| `EMAIL_FROM_NAME` | `Daradjat Academy` | display name next to it |
| `APP_PUBLIC_URL` | — | public URL of the platform, for the button in each email |
| `EMAIL_REDIRECT_ALL_TO` | — | send **every** email to this one address instead (safe testing) |
| `EMAIL_MAX_ATTEMPTS` | `5` | attempts for a temporary failure before a message is marked failed |

### What is sent, and to whom

| Email | When | Recipient |
| --- | --- | --- |
| Reminder | Monday 09:00 | each teacher who still owes a report — one email listing their outstanding groups |
| Overdue reminder | Wednesday 09:00 | the same teachers, once |
| Missing-reports digest | Wednesday 09:00 | every Super Admin; each Pedagogy Manager for their own branch |
| Report submitted / resubmitted | on submission | every Super Admin; the Pedagogy Managers of the report's branch |
| Submission confirmation | on submission | the teacher |
| Returned for correction | on return | the teacher, with the reviewer's note; a copy to the other reviewers |
| Reviewed | on review | the teacher |

A teacher is emailed at the email of their login account, or the contact email
on their teacher record if they have no account. A teacher with no address, or
with one that is not an email address, is recorded as *skipped* with the reason
and flagged in the missing-reports list — the reminder for everyone else still
goes out.

Emails are Arabic, right-to-left. The reminder names each outstanding group,
subject and course, gives the deadline, and its button opens the teacher
platform directly on the weekly-report page
(`<APP_PUBLIC_URL>/pages/teacher.html#weekly-report`). Emails never contain a
report's text.

### Delivery guarantees

- An email is a row in the `Notification` table, written in the same database
  transaction as the event that causes it. Submitting a report never waits for,
  or fails because of, the email provider.
- Each row has a unique key (week + reminder + teacher), so a reminder cannot be
  queued twice — however often the scheduler runs, and across restarts.
- A row is claimed before it is sent, so two instances never send the same
  message.
- Temporary failures (Gmail rate limits, Google errors, network) are retried
  after 1, 5, 15, 60 and 180 minutes — or at the time Gmail names in a
  *"Retry after"* — then parked as *failed*. Permanent ones (revoked
  authorization, rejected address, missing permission) are parked as *failed*
  at once. Super Admin sees the reason and can requeue them.
- `EMAIL_REDIRECT_ALL_TO` is applied at every attempt, immediately before Gmail
  is called — first sends, retries, requeued messages and the test email alike.
- Delivery is **at least once**, not exactly once. Gmail's API has no
  idempotency key, so a message can be sent twice in two rare cases: Gmail
  accepts it but its answer is lost on the way back (the retry sends it again),
  or the server stops — crash or redeploy — between Gmail accepting it and the
  row being marked sent (the row is requeued after 10 minutes).
- Before a reminder is actually sent, the system re-checks that the teacher
  still owes a report; if they submitted in the meantime it is skipped. A
  *before the deadline* reminder not sent by the time Tuesday ends is skipped
  too, rather than sent late.
- A reminder that was missed entirely (server down across Monday morning) is
  still sent later that Monday or on Tuesday, once; after Tuesday ends it is
  stale and is not sent.
- Logs contain the message type, id and a masked address — never a subject,
  body or key. The row stores the provider's message id once accepted.

## 3. PDF download and printing

Weekly reports, session observations and group progress records can be
downloaded as PDF or printed, wherever they are shown, by anyone allowed to see
them:

| Record | Teacher (own records) | Managers / Super Admin |
| --- | --- | --- |
| Weekly report | Weekly report page: the open report and each history row | Super Admin → Weekly reports: the open report, or tick several in the list; managers → Weekly reports follow-up → *View* |
| Session observation | Observations page: each observation | Teacher follow-up page → *View* on an observation |
| Group progress | My groups: each group card | Teacher follow-up page → *View* on an observation → *Group progress record* |

The two buttons are **تحميل PDF / Download PDF** and **طباعة / Print**. Print
sends the very same PDF to the browser's print dialog, so paper and download
are identical.

- PDFs are generated by the server (`pdfkit`), A4 portrait, with the Cairo font
  shipped in `assets/fonts` (SIL Open Font License) — Arabic and Latin, shaped
  and laid out right-to-left. Long records continue on further A4 pages; nothing
  is clipped. Labels follow the interface language (`?lang=en`).
- A PDF contains only fields the record has. An empty optional field prints as
  a dash; a report that was never reviewed has no review section.
- The server applies the same rules as the screens: a teacher's own records, a
  manager's branch and specializations, never a draft for a reviewer. A
  selection that includes even one record outside the caller's scope is refused
  as a whole (404).
- "Group progress" is the figure the application already computes from the
  teacher's observations (`OBSERVATION_GROUP_PROGRESS_MODE`: average or latest),
  with the observations it comes from. The application holds no per-student
  progress record, so there is none to export.
- Copying Arabic text out of a PDF can reorder some letter pairs; that is a
  limit of PDF text extraction, not of what is displayed or printed.

Endpoints: `GET /teachers/me/weekly-reports/:id/pdf`,
`GET /weekly-reports/export/pdf?ids=…`, `GET /teachers/me/observations/:id/pdf`,
`GET /observations/export/pdf?ids=…`,
`GET /teachers/me/groups/:groupId/progress/pdf`,
`GET /observations/groups/:groupId/progress/pdf`.

## 4. The background worker

| Variable | Default | Meaning |
| --- | --- | --- |
| `BACKGROUND_JOBS_ENABLED` | `true` (`false` under `NODE_ENV=test`) | run the loop in this process |
| `BACKGROUND_JOBS_INTERVAL_SECONDS` | `60` | seconds between passes |

One in-process loop queues due reminders and delivers emails. It also runs
right after a report is submitted or reviewed. All of its state is in the
database and every step claims its rows first, so a redeploy in the middle of a
pass, or two instances running at once, cannot send an email twice. Reminder
times are computed in `ACADEMY_TIMEZONE`, not in the server's time zone. No
queue server or cron service is required.

## 5. Roles and specializations

| Role | Reports and observations visible | Can review / return | Other |
| --- | --- | --- | --- |
| `SUPER_ADMIN` | all branches, all courses | yes | email status and retries; accounts, ranks, scores; course specializations |
| `PEDAGOGIES` | own branch, all courses | yes | — |
| `CODING_MANAGER` | own branch, courses carrying *Coding* | no (read-only) | — |
| `ROBOTICS_MANAGER` | own branch, courses carrying *Robotics* | no (read-only) | — |
| `LANGUAGES_MANAGER` | own branch, courses carrying *Languages* | no (read-only) | — |
| `TEACHER` | own records only | — | writes and submits own reports |
| `ADMIN` | none | — | — |

A manager's branch is the branch of their own teacher record.

**A course can carry several specializations.** Super Admin ticks any of
*Coding*, *Robotics*, *Languages* in *Programs → add / edit course →
Specializations*. A course marked Coding **and** Robotics is followed by both
the Coding Manager and the Robotics Manager; the Languages Manager does not see
it. A course with no specialization is followed by Super Admin and the Pedagogy
Manager only. The Programs list shows each course's specializations and can be
filtered by one, or by "no specialization". The same rule applies to weekly
reports, session observations, group progress records and their PDFs, and it is
enforced by the server on every list, detail and export.

Manager roles are teacher accounts, so a manager who also teaches writes their
own reports like any teacher.

## 6. Database migrations

Both are additive — no column or row is dropped — and are applied by the
existing start command (`prisma migrate deploy`).

- `20261012120000_weekly_reports`: weekly reports, their history and the email
  outbox.
- `20261013090000_course_specializations`: adds `Course.specializations` (a
  list) and copies each course's existing single specialization into it, so
  every course keeps exactly what it had; a course that had none gets an empty
  list. Nothing is inferred from course names. Also adds
  `Notification.providerMessageId`.

Left in place, unused, because removing them would be a destructive migration:
`Course.specialization` (the old single value) and the `WeeklyReport.sheetSync*`
columns with their `SheetSyncStatus` type. They are never returned by the API.

To list the courses that still need a decision after migrating (read-only):

```sql
SELECT c.id, c.name, c."isActive",
       array_agg(DISTINCT b.name) FILTER (WHERE b.name IS NOT NULL) AS branches
FROM "Course" c
LEFT JOIN "CourseTerm" t ON t."courseId" = c.id AND t."isDeleted" = false
LEFT JOIN "Group" g ON g."courseTermId" = t.id AND g."isDeleted" = false
LEFT JOIN "Branch" b ON b.id = g."branchId"
WHERE c."isDeleted" = false AND cardinality(c.specializations) = 0
GROUP BY c.id ORDER BY c.name;
```
