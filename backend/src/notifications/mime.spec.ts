import {
  buildMimeMessage,
  encodeAddress,
  encodeHeader,
  toGmailRaw,
} from './mime';

/** Splits a built message into its headers and its decoded text / HTML parts. */
function parse(mime: string) {
  const [head, ...rest] = mime.split('\r\n\r\n');
  const body = rest.join('\r\n\r\n');
  const boundary = /boundary="([^"]+)"/.exec(head)![1];
  const parts = body
    .split(`--${boundary}`)
    .slice(1, -1)
    .map((part) => {
      const [partHead, partBody] = part.replace(/^\r\n/, '').split('\r\n\r\n');
      return {
        type: /Content-Type: ([^;]+)/.exec(partHead)![1],
        content: Buffer.from(partBody.replace(/\s+/g, ''), 'base64').toString(
          'utf8',
        ),
      };
    });
  return { head, parts };
}

/** RFC 2047 decoding of a header value, enough for the tests. */
function decodeHeader(value: string): string {
  return value
    .replace(/\r\n /g, '')
    .replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b64: string) =>
      Buffer.from(b64, 'base64').toString('utf8'),
    );
}
const header = (head: string, name: string) =>
  new RegExp(`^${name}: (.*(?:\\r\\n .*)*)`, 'm').exec(head)![1];

describe('MIME messages for the Gmail API', () => {
  const message = {
    from: 'academy@gmail.com',
    fromName: 'أكاديمية درجات',
    to: 'teacher@example.com',
    toName: 'Sara Benali',
    subject: 'تذكير: أكمل تقريرك الأسبوعي — آخر أجل 2026-10-13 23:59',
    html: '<p dir="rtl">مرحبا <strong>Sara</strong></p>',
    text: 'مرحبا Sara',
  };

  it('has the sender, recipient and subject, with Arabic encoded as RFC 2047 words', () => {
    const { head } = parse(buildMimeMessage(message));
    expect(decodeHeader(header(head, 'From'))).toBe(
      'أكاديمية درجات <academy@gmail.com>',
    );
    expect(header(head, 'To')).toBe('"Sara Benali" <teacher@example.com>');
    expect(decodeHeader(header(head, 'Subject'))).toBe(message.subject);
    // Only ASCII on the wire, and no encoded word longer than RFC 2047 allows.
    expect(head).toMatch(/^[\x00-\x7f]*$/);
    for (const word of head.match(/=\?UTF-8\?B\?[^?]+\?=/g) ?? []) {
      expect(word.length).toBeLessThanOrEqual(75);
    }
    expect(head).toContain('MIME-Version: 1.0');
  });

  it('carries the text and the HTML version, both UTF-8, HTML last', () => {
    const { parts } = parse(buildMimeMessage(message));
    expect(parts).toEqual([
      { type: 'text/plain', content: 'مرحبا Sara' },
      {
        type: 'text/html',
        content: '<p dir="rtl">مرحبا <strong>Sara</strong></p>',
      },
    ]);
  });

  it('keeps a long Arabic report body intact through base64 line wrapping', () => {
    const long = 'الفقرة '.repeat(2000);
    const mime = buildMimeMessage({ ...message, html: long, text: long });
    expect(mime.split('\r\n').every((line) => line.length <= 998)).toBe(true);
    expect(parse(mime).parts[1].content).toBe(long);
  });

  it('cannot be made to add headers through a name, an address or a subject', () => {
    const mime = buildMimeMessage({
      ...message,
      toName: 'Sara\r\nBcc: spy@example.com',
      subject: 'Hello\r\nBcc: spy@example.com',
    });
    const { head } = parse(mime);
    expect(head).not.toMatch(/^Bcc:/m);
    expect(
      head
        .split('\r\n')
        .filter((line) => /^[A-Za-z-]+:/.test(line))
        .map((line) => line.split(':')[0]),
    ).toEqual(['From', 'To', 'Subject', 'MIME-Version', 'Content-Type']);
  });

  it('encodes names and plain values the way mail clients expect', () => {
    expect(encodeHeader('Weekly report')).toBe('Weekly report');
    expect(encodeAddress('a@b.co')).toBe('a@b.co');
    expect(encodeAddress('a@b.co', 'O"Neil')).toBe('"O\\"Neil" <a@b.co>');
    expect(encodeHeader('درجات')).toBe(
      `=?UTF-8?B?${Buffer.from('درجات').toString('base64')}?=`,
    );
  });

  it('adds diagnostic headers when asked, and produces base64url for Gmail', () => {
    const mime = buildMimeMessage({
      ...message,
      headers: { 'X-Daradjat-Test-Original-Recipient': 'teacher@example.com' },
    });
    expect(mime).toContain(
      'X-Daradjat-Test-Original-Recipient: teacher@example.com',
    );
    const raw = toGmailRaw(mime);
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(raw, 'base64url').toString('utf8')).toBe(mime);
  });
});
