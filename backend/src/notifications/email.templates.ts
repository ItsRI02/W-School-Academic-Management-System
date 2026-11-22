/**
 * The emails of the weekly-report workflow. Arabic, right-to-left, plain inline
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
    ? `<p style="margin:22px 0 6px;"><a href="${esc(cta.url)}" style="display:inline-block;background:#0f8f8c;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:11px 26px;border-radius:24px;">${esc(cta.label)}</a></p>`
    : '';
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f2f7f7;">
<div dir="rtl" style="max-width:600px;margin:0 auto;padding:24px 16px;font-family:Tahoma,Arial,sans-serif;text-align:right;">
  <div style="background:#075d68;color:#ffffff;border-radius:16px 16px 0 0;padding:18px 24px;font-size:18px;font-weight:700;">أكاديمية درجات · Daradjat Academy</div>
  <div style="background:#ffffff;border:1px solid #dbe9ea;border-top:none;border-radius:0 0 16px 16px;padding:24px;">
    <h1 style="margin:0 0 16px;font-size:19px;color:#075d68;">${esc(title)}</h1>
    ${body}${button}
  </div>
  <p style="margin:14px 4px 0;font-size:12px;color:#6b8388;">رسالة آلية من منصة أكاديمية درجات — لا تردّ عليها.</p>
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
  return `<ul style="margin:0 0 14px;padding:0 20px 0 0;font-size:15px;line-height:1.9;color:#243b42;">${rows}</ul>`;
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
    ? `السلام عليكم ${esc(data.recipientName)}،`
    : 'السلام عليكم،';
  const week = `أسبوع ${esc(data.weekStart)}`;
  const where = `<strong>${esc(data.groupName)}</strong> · ${esc(data.subjectName)}`;
  const deadline = data.deadlineText
    ? `${esc(data.deadlineText)}${data.timezone ? ` (${esc(data.timezone)})` : ''}`
    : '';
  const teacherCta = appUrl
    ? {
        label: 'فتح التقرير الأسبوعي',
        // Opens the teacher platform directly on its weekly-report page.
        url: `${appUrl}/pages/teacher.html#weekly-report`,
      }
    : null;
  const reviewerCta = appUrl
    ? { label: 'فتح المنصة', url: `${appUrl}/index.html` }
    : null;

  let subject: string;
  let title: string;
  let paragraphs: string[];
  let cta = teacherCta;
  let listText = '';

  switch (type) {
    case NOTIFICATION_TYPES.REMINDER:
      subject =
        `تذكير: أكمل تقريرك الأسبوعي — آخر أجل ${data.deadlineText ?? ''}`.trim();
      title = 'تذكير بالتقرير الأسبوعي';
      paragraphs = [
        hello,
        `يُرجى إكمال وإرسال التقرير الأسبوعي (${week}) لكل مجموعة من المجموعات التالية:`,
        itemsList(data.items),
        `آخر أجل للإرسال: <strong>${deadline}</strong>.`,
        'يتضمن التقرير ما تم تدريسه في الحصة السابقة وخطة الحصة القادمة. اضغط الزر أدناه لفتح صفحة التقرير مباشرة.',
      ];
      listText = itemsText(data.items);
      break;
    case NOTIFICATION_TYPES.OVERDUE:
      subject = `تقرير أسبوعي متأخر — ${data.weekStart ?? ''}`.trim();
      title = 'تقرير أسبوعي متأخر';
      paragraphs = [
        hello,
        `انقضى أجل التقرير الأسبوعي (${week}) يوم <strong>${deadline}</strong> ولم يُرسَل بعد للمجموعات التالية:`,
        itemsList(data.items),
        'يُرجى إرساله في أقرب وقت؛ سيُسجَّل كتقرير متأخر.',
      ];
      listText = itemsText(data.items);
      break;
    case NOTIFICATION_TYPES.SUBMITTED:
      subject = `${data.isResubmission ? 'إعادة إرسال تقرير أسبوعي' : 'تقرير أسبوعي جديد'} — ${data.teacherName ?? ''} · ${data.groupName ?? ''}`;
      title = data.isResubmission
        ? 'أُعيد إرسال تقرير أسبوعي بعد التصحيح'
        : 'تم إرسال تقرير أسبوعي';
      paragraphs = [
        hello,
        `${data.isResubmission ? 'أعاد' : 'أرسل'} الأستاذ <strong>${esc(data.teacherName)}</strong> تقريره الأسبوعي (${week}) لـ ${where}.`,
        ...(data.isLate
          ? ['<strong>ملاحظة:</strong> أُرسل هذا التقرير بعد انقضاء الأجل.']
          : []),
        'يمكنكم الاطلاع عليه ومراجعته من المنصة.',
      ];
      cta = reviewerCta;
      break;
    case NOTIFICATION_TYPES.CONFIRMATION:
      subject = `تم استلام تقريرك الأسبوعي — ${data.groupName ?? ''}`;
      title = 'تم استلام تقريرك الأسبوعي';
      paragraphs = [
        hello,
        `استلمنا تقريرك الأسبوعي (${week}) لـ ${where}.`,
        ...(data.isLate
          ? ['سُجّل هذا التقرير كتقرير متأخر لأنه أُرسل بعد الأجل.']
          : []),
        'ستصلك رسالة إن احتاج التقرير إلى تصحيح.',
      ];
      break;
    case NOTIFICATION_TYPES.RETURNED:
      subject = `تقريرك الأسبوعي يحتاج إلى تصحيح — ${data.groupName ?? ''}`;
      title = 'أُعيد تقريرك الأسبوعي للتصحيح';
      paragraphs = [
        hello,
        `أعاد ${esc(data.reviewerName ?? 'المراجِع')} تقريرك الأسبوعي (${week}) لـ ${where} للتصحيح.`,
        `<strong>ملاحظة المراجِع:</strong> ${esc(data.note ?? '—')}`,
        'يُرجى تصحيح التقرير ثم إعادة إرساله من المنصة.',
      ];
      break;
    case NOTIFICATION_TYPES.RETURNED_COPY:
      subject = `أُعيد تقرير أسبوعي للتصحيح — ${data.teacherName ?? ''} · ${data.groupName ?? ''}`;
      title = 'أُعيد تقرير أسبوعي للتصحيح';
      paragraphs = [
        hello,
        `أعاد ${esc(data.reviewerName ?? 'المراجِع')} التقرير الأسبوعي (${week}) للأستاذ <strong>${esc(data.teacherName)}</strong> — ${where} — للتصحيح.`,
        `<strong>ملاحظة المراجِع:</strong> ${esc(data.note ?? '—')}`,
      ];
      cta = reviewerCta;
      break;
    case NOTIFICATION_TYPES.REVIEWED:
      subject = `تمت مراجعة تقريرك الأسبوعي — ${data.groupName ?? ''}`;
      title = 'تمت مراجعة تقريرك الأسبوعي';
      paragraphs = [
        hello,
        `راجع ${esc(data.reviewerName ?? 'المراجِع')} تقريرك الأسبوعي (${week}) لـ ${where}.`,
        ...(data.note
          ? [`<strong>ملاحظة المراجِع:</strong> ${esc(data.note)}`]
          : []),
      ];
      break;
    case NOTIFICATION_TYPES.MISSING_DIGEST:
      subject = `تقارير أسبوعية ناقصة (${(data.items ?? []).length}) — ${data.weekStart ?? ''}`;
      title = 'تقارير أسبوعية لم تُرسَل في الأجل';
      paragraphs = [
        hello,
        `انقضى أجل التقارير الأسبوعية (${week}) يوم <strong>${deadline}</strong>. التقارير التالية لم تُرسَل بعد:`,
        itemsList(data.items),
      ];
      listText = itemsText(data.items);
      cta = reviewerCta;
      break;
    case NOTIFICATION_TYPES.TEST:
      subject = 'رسالة تجريبية — أكاديمية درجات';
      title = 'رسالة تجريبية';
      paragraphs = [
        hello,
        'هذه رسالة تجريبية أُرسلت من لوحة المسؤول الأعلى للتأكد من أن إعدادات البريد الإلكتروني تعمل.',
        'إذا وصلتك هذه الرسالة فالإرسال يعمل. لا حاجة لأي إجراء.',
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
