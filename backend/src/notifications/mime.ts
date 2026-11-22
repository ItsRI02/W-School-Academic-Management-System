import { randomBytes } from 'crypto';

export type MimeMessage = {
  from: string;
  fromName?: string | null;
  to: string;
  toName?: string | null;
  subject: string;
  html: string;
  text: string;
  /** Extra headers, e.g. for test mode. Names are fixed by the caller; values are encoded. */
  headers?: Record<string, string>;
};

/** Header values never carry a line break: that would let a value add headers of its own. */
function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * RFC 2047 encoded-words for a header value that is not plain ASCII (Arabic
 * subjects and names). Split on character boundaries so that each word stays
 * under the 75-character limit and no UTF-8 sequence is cut in two.
 */
export function encodeHeader(value: string): string {
  const clean = oneLine(value);
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  const words: string[] = [];
  let chunk = '';
  for (const char of clean) {
    if (Buffer.byteLength(chunk + char, 'utf8') > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  return words
    .map(
      (word) => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`,
    )
    .join('\r\n ');
}

/** "Name <address>", with the name encoded and quoted as needed. */
export function encodeAddress(address: string, name?: string | null): string {
  const clean = oneLine(address);
  if (!name) return clean;
  const display = oneLine(name);
  const encoded = /^[\x20-\x7e]*$/.test(display)
    ? `"${display.replace(/["\\]/g, '\\$&')}"`
    : encodeHeader(display);
  return `${encoded} <${clean}>`;
}

/** Base64, wrapped at 76 characters as MIME requires. */
function base64Body(content: string): string {
  return (
    Buffer.from(content, 'utf8')
      .toString('base64')
      .match(/.{1,76}/g)
      ?.join('\r\n') ?? ''
  );
}

/**
 * Builds the RFC 5322 message the Gmail API expects: a multipart/alternative
 * with the plain-text and the HTML version (the HTML last, as the preferred
 * one), both UTF-8 and base64-encoded so Arabic passes through untouched.
 */
export function buildMimeMessage(message: MimeMessage): string {
  const boundary = `daradjat_${randomBytes(12).toString('hex')}`;
  const headers = [
    `From: ${encodeAddress(message.from, message.fromName)}`,
    `To: ${encodeAddress(message.to, message.toName)}`,
    `Subject: ${encodeHeader(message.subject)}`,
    'MIME-Version: 1.0',
    ...Object.entries(message.headers ?? {}).map(
      ([name, value]) => `${name}: ${encodeHeader(value)}`,
    ),
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  return [
    ...headers,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    base64Body(message.text),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    base64Body(message.html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

/** The `raw` field of users.messages.send: the whole message, base64url-encoded. */
export function toGmailRaw(mime: string): string {
  return Buffer.from(mime, 'utf8').toString('base64url');
}
