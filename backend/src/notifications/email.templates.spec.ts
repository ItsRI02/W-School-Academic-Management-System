import { NOTIFICATION_TYPES, renderEmail } from './email.templates';
import { maskEmail } from './email.transport';

const data = {
  recipientName: 'Sara Benali',
  teacherName: 'Karim Haddad',
  groupName: 'Group A',
  subjectName: 'Python',
  weekStart: '2026-10-10',
  deadlineText: '2026-10-13 00:00',
  timezone: 'Europe/Warsaw',
  items: [{ groupName: 'Group A', subjectName: 'Python' }],
};

describe('weekly report emails', () => {
  it.each(Object.values(NOTIFICATION_TYPES))(
    '%s renders as a left-to-right English email with a subject and a text part',
    (type) => {
      const email = renderEmail(type, data, 'https://academy.example');
      expect(email.subject.length).toBeGreaterThan(5);
      expect(email.html).toContain('<html lang="en" dir="ltr">');
      expect(email.html).toContain('https://academy.example/');
      expect(email.text).not.toMatch(/<[a-z]/i);
      expect(email.text.length).toBeGreaterThan(20);
    },
  );

  it('escapes everything a person typed', () => {
    const email = renderEmail(
      NOTIFICATION_TYPES.RETURNED,
      {
        ...data,
        groupName: '<img src=x onerror=alert(1)>',
        note: '<script>alert("x")</script>',
        reviewerName: 'A & B',
      },
      null,
    );
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<img');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).toContain('A &amp; B');
  });

  it('has no link when APP_PUBLIC_URL is not configured, and says when a report is late', () => {
    const email = renderEmail(
      NOTIFICATION_TYPES.SUBMITTED,
      { ...data, isLate: true },
      null,
    );
    expect(email.html).not.toContain('<a href');
    expect(email.html).toContain('after the deadline');
  });

  it('links only to pages of APP_PUBLIC_URL, with nothing secret in the link', () => {
    const teacher = renderEmail(
      NOTIFICATION_TYPES.REMINDER,
      data,
      'https://academy.example',
    );
    const reviewer = renderEmail(
      NOTIFICATION_TYPES.MISSING_DIGEST,
      data,
      'https://academy.example',
    );
    const links = (html: string) =>
      [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(links(teacher.html)).toEqual([
      'https://academy.example/pages/teacher.html#weekly-report',
    ]);
    expect(links(reviewer.html)).toEqual([
      'https://academy.example/index.html',
    ]);
    // The text version carries the same single link, and no query string anywhere.
    expect(teacher.text).toContain(
      'https://academy.example/pages/teacher.html#weekly-report',
    );
    expect(teacher.html + teacher.text).not.toMatch(/[?&](token|key|code)=/i);
  });

  it('the text version reads naturally: no HTML entities left from escaping', () => {
    const email = renderEmail(
      NOTIFICATION_TYPES.RETURNED,
      { ...data, reviewerName: "O'Neil & Co", note: 'use <b> less' },
      null,
    );
    expect(email.text).toContain("O'Neil & Co");
    expect(email.text).toContain('use <b> less');
    expect(email.text).not.toMatch(/&(amp|lt|gt|quot|#39);/);
    // …while the HTML version stays escaped.
    expect(email.html).toContain('O&#39;Neil &amp; Co');
  });

  it('refuses an unknown type', () => {
    expect(() => renderEmail('SOMETHING_ELSE', data, null)).toThrow(
      'Unknown notification type',
    );
  });

  it('masks addresses for logs', () => {
    expect(maskEmail('sara.benali@example.pl')).toBe('s***@example.pl');
    expect(maskEmail('not-an-address')).toBe('***');
  });
});
