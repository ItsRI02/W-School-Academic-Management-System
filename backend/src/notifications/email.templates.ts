/**
 * The emails of the weekly-report workflow. English, left-to-right, plain inline
 * styles (mail clients ignore stylesheets). Every value interpolated into HTML
 * goes through esc(): names, group names and review notes are user input.
 *
 * Emails deliberately carry no report body — they say what happened and link to
 * the platform, where the reader's role decides what they may see.
 */
export const NOTIFICATION_TYPES = {
  REMINDER: 'WEEKLY_REPORT_REMINDER',
  OVERDUE: 'WEEKLY_REPORT_OVERDUE',
  SUBMITTED: 'WEEKLY_REPORT_SUBMITTED',
  CONFIRMATION: 'WEEKLY_REPORT_CONFIRMATION',
  RETURNED: 'WEEKLY_REPORT_RETURNED',
  RETURNED_COPY: 'WEEKLY_REPORT_RETURNED_COPY',
  REVIEWED: 'WEEKLY_REPORT_REVIEWED',
  MISSING_DIGEST: 'WEEKLY_REPORT_MISSING_DIGEST',
  /** Sent on demand by SUPER_ADMIN to check that delivery is configured. */
  TEST: 'EMAIL_TEST',
} as const;

export type NotificationType =
  (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];

/** Template input. Stored as Notification.data and rendered when the message is sent. */
export type NotificationData = {
  recipientName?: string | null;
  teacherName?: string;
  groupName?: string;
  subjectName?: string;
  /** "YYYY-MM-DD" */
  weekStart?: string;
  /** Deadline as the academy's wall clock, e.g. "2026-10-13 00:00". */
  deadlineText?: string;
  timezone?: string;
  isLate?: boolean;
  isResubmission?: boolean;
  note?: string | null;
  reviewerName?: string;
  /** Reports still missing: for reminders (the teacher's own) and the digest (per teacher). */
  items?: {
    teacherName?: string;
    groupName: string;
    subjectName: string;
    courseName?: string;
  }[];
};

export type RenderedEmail = { subject: string; html: string; text: string };

function esc(value: string | number | null | undefined): string {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
}

function layout(
  title: string,
  paragraphs: string[],
  cta: { label: string; url: string } | null,
): string {
  const body = paragraphs
    .map((p) =>
      // A list is a block of its own: it is never wrapped in a paragraph.
      p.startsWith('<ul')
        ? p
        : `<p style="margin:0 0 14px;font-size:15px;line-height:1.9;color:#243b42;">${p}</p>`,
    )
    .join('');
  const button = cta
    ? `<p style="margin:22px 0 6px;"><a href="${esc(cta.url)}" style="display:inline-block;background:#4F46E5;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:11px 26px;border-radius:24px;">${esc(cta.label)}</a></p>`
    : '';
  return `<!doctype html>
<html lang="en" dir="ltr">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#F8FAFC;">
<div dir="ltr" style="max-width:600px;margin:0 auto;padding:24px 16px;font-family:Tahoma,Arial,sans-serif;text-align:left;">
  <div style="background:#0F172A;color:#ffffff;border-radius:16px 16px 0 0;padding:18px 24px;font-size:18px;font-weight:700;">W School</div>
  <div style="background:#ffffff;border:1px solid #E2E8F0;border-top:none;border-radius:0 0 16px 16px;padding:24px;">
    <h1 style="margin:0 0 16px;font-size:19px;color:#0F172A;">${esc(title)}</h1>
    ${body}${button}
  </div>
  <p style="margin:14px 4px 0;font-size:12px;color:#6b8388;">This is an automated message from W School. Please do not reply.</p>
</div>
</body>
</html>`;
}

function itemsList(items: NotificationData['items']): string {
  const rows = (items ?? [])
    .map(
      (item) =>
        `<li style="margin:0 0 6px;">${item.teacherName ? `<strong>${esc(item.teacherName)}</strong> — ` : ''}${esc(item.groupName)} · ${esc(item.subjectName)}${item.courseName ? ` (${esc(item.courseName)})` : ''}</li>`,
    )
    .join('');
  return `<ul style="margin:0 0 14px;padding:0 0 0 20px;font-size:15px;line-height:1.9;color:#243b42;">${rows}</ul>`;
}

function itemsText(items: NotificationData['items']): string {
  return (items ?? [])
    .map(
      (item) =>
        `- ${item.teacherName ? `${item.teacherName} — ` : ''}${item.groupName} · ${item.subjectName}${item.courseName ? ` (${item.courseName})` : ''}`,
    )
    .join('\n');
}

/** The plain-text version of a paragraph: no tags, and esc() undone (no "&#39;" for a reader). */
function strip(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(
      /&(amp|lt|gt|quot|#39);/g,
      (_, entity: string) =>
        ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[entity]!,
    );
}

/** Renders one notification. `appUrl` is APP_PUBLIC_URL, or null when it is not configured. */
export function renderEmail(
  type: string,
  data: NotificationData,
  appUrl: string | null,
): RenderedEmail {
  const hello = data.recipientName
    ? `Hello ${esc(data.recipientName)},`
    : 'Hello,';
  const week = `week of ${esc(data.weekStart)}`;
  const where = `<strong>${esc(data.groupName)}</strong> · ${esc(data.subjectName)}`;
  const deadline = data.deadlineText
    ? `${esc(data.deadlineText)}${data.timezone ? ` (${esc(data.timezone)})` : ''}`
    : '';
  const teacherCta = appUrl
    ? {
        label: 'Open weekly report',
        // Opens the teacher platform directly on its weekly-report page.
        url: `${appUrl}/pages/teacher.html#weekly-report`,
      }
    : null;
  const reviewerCta = appUrl
    ? { label: 'Open W School', url: `${appUrl}/index.html` }
    : null;

  let subject: string;
  let title: string;
  let paragraphs: string[];
  let cta = teacherCta;
  let listText = '';

  switch (type) {
    case NOTIFICATION_TYPES.REMINDER:
      subject =
        `Reminder: complete your weekly report — deadline ${data.deadlineText ?? ''}`.trim();
      title = 'Weekly report reminder';
      paragraphs = [
        hello,
        `Please complete and submit your weekly report (${week}) for each of the following groups:`,
        itemsList(data.items),
        `Submission deadline: <strong>${deadline}</strong>.`,
        'The report covers the previous session and the plan for the upcoming session. Use the button below to open the report page.',
      ];
      listText = itemsText(data.items);
      break;
    case NOTIFICATION_TYPES.OVERDUE:
      subject = `Overdue weekly report — ${data.weekStart ?? ''}`.trim();
      title = 'Overdue weekly report';
      paragraphs = [
        hello,
        `The weekly report deadline (${week}) passed on <strong>${deadline}</strong>. Reports are still missing for the following groups:`,
        itemsList(data.items),
        'Please submit the report as soon as possible. It will be recorded as late.',
      ];
      listText = itemsText(data.items);
      break;
    case NOTIFICATION_TYPES.SUBMITTED:
      subject = `${data.isResubmission ? 'Weekly report resubmitted' : 'New weekly report'} — ${data.teacherName ?? ''} · ${data.groupName ?? ''}`;
      title = data.isResubmission
        ? 'Weekly report resubmitted after correction'
        : 'Weekly report submitted';
      paragraphs = [
        hello,
        `Teacher <strong>${esc(data.teacherName)}</strong> ${data.isResubmission ? 'resubmitted' : 'submitted'} a weekly report (${week}) for ${where}.`,
        ...(data.isLate
          ? ['<strong>Note:</strong> This report was submitted after the deadline.']
          : []),
        'You can view and review it on the platform.',
      ];
      cta = reviewerCta;
      break;
    case NOTIFICATION_TYPES.CONFIRMATION:
      subject = `Your weekly report has been received — ${data.groupName ?? ''}`;
      title = 'Your weekly report has been received';
      paragraphs = [
        hello,
        `We received your weekly report (${week}) for ${where}.`,
        ...(data.isLate
          ? ['This report was recorded as late because it was submitted after the deadline.']
          : []),
        'You will receive a message if the report needs correction.',
      ];
      break;
    case NOTIFICATION_TYPES.RETURNED:
      subject = `Your weekly report needs correction — ${data.groupName ?? ''}`;
      title = 'Your weekly report was returned for correction';
      paragraphs = [
        hello,
        `${esc(data.reviewerName ?? 'The reviewer')} returned your weekly report (${week}) for ${where} for correction.`,
        `<strong>Reviewer note:</strong> ${esc(data.note ?? '—')}`,
        'Please correct the report and resubmit it on the platform.',
      ];
      break;
    case NOTIFICATION_TYPES.RETURNED_COPY:
      subject = `Weekly report returned for correction — ${data.teacherName ?? ''} · ${data.groupName ?? ''}`;
      title = 'Weekly report returned for correction';
      paragraphs = [
        hello,
        `${esc(data.reviewerName ?? 'The reviewer')} returned the weekly report (${week}) from teacher <strong>${esc(data.teacherName)}</strong> — ${where} — for correction.`,
        `<strong>Reviewer note:</strong> ${esc(data.note ?? '—')}`,
      ];
      cta = reviewerCta;
      break;
    case NOTIFICATION_TYPES.REVIEWED:
      subject = `Your weekly report has been reviewed — ${data.groupName ?? ''}`;
      title = 'Your weekly report has been reviewed';
      paragraphs = [
        hello,
        `${esc(data.reviewerName ?? 'The reviewer')} reviewed your weekly report (${week}) for ${where}.`,
        ...(data.note
          ? [`<strong>Reviewer note:</strong> ${esc(data.note)}`]
          : []),
      ];
      break;
    case NOTIFICATION_TYPES.MISSING_DIGEST:
      subject = `Missing weekly reports (${(data.items ?? []).length}) — ${data.weekStart ?? ''}`;
      title = 'Weekly reports not submitted by the deadline';
      paragraphs = [
        hello,
        `The weekly report deadline (${week}) passed on <strong>${deadline}</strong>. The following reports have not yet been submitted:`,
        itemsList(data.items),
      ];
      listText = itemsText(data.items);
      cta = reviewerCta;
      break;
    case NOTIFICATION_TYPES.TEST:
      subject = 'Test email — W School';
      title = 'Test email';
      paragraphs = [
        hello,
        'This test email was sent from the Super Admin dashboard to verify email configuration.',
        'If you received this email, delivery is working. No action is required.',
      ];
      cta = reviewerCta;
      break;
    default:
      throw new Error(`Unknown notification type "${type}"`);
  }

  const html = layout(title, paragraphs, cta);
  const text = [
    title,
    '',
    ...paragraphs.filter((p) => !p.startsWith('<ul')).map((p) => strip(p)),
    ...(listText ? [listText] : []),
    ...(cta ? ['', cta.url] : []),
  ].join('\n');

  return { subject, html, text };
}
