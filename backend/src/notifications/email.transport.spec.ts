import { Logger } from '@nestjs/common';

import { emailConfig, isEmailAddress } from './email.config';
import { EmailDeliveryError } from './email.errors';
import { EmailTransport } from './email.transport';
import { GmailClient } from './gmail.client';

const KEYS = [
  'EMAIL_PROVIDER',
  'EMAIL_FROM_NAME',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GMAIL_REFRESH_TOKEN',
  'GMAIL_SENDER_EMAIL',
  'EMAIL_REDIRECT_ALL_TO',
  'APP_PUBLIC_URL',
];
const message = {
  to: 'teacher@example.com',
  toName: 'Sara Benali',
  subject: 'تذكير',
  html: '<p dir="rtl">مرحبا</p>',
  text: 'مرحبا',
};
const configureGmail = () => {
  process.env.EMAIL_PROVIDER = 'gmail';
  process.env.GOOGLE_CLIENT_ID = 'client.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'FAKE-CLIENT-SECRET';
  process.env.GMAIL_REFRESH_TOKEN = '1//FAKE-REFRESH-TOKEN';
  process.env.GMAIL_SENDER_EMAIL = 'academy@gmail.com';
};

/** The message the Gmail API would have received, decoded. */
function sent(gmailSend: jest.SpyInstance, call = 0) {
  const raw = gmailSend.mock.calls[call][2] as string;
  const mime = Buffer.from(raw, 'base64url').toString('utf8');
  const [head, ...body] = mime.split('\r\n\r\n');
  const decode = (value: string) =>
    value
      .replace(/\r\n /g, '')
      .replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b: string) =>
        Buffer.from(b, 'base64').toString('utf8'),
      );
  const get = (name: string) => {
    const m = new RegExp(`^${name}: (.*(?:\\r\\n .*)*)`, 'm').exec(head);
    return m ? decode(m[1]) : null;
  };
  const parts = body
    .join('\r\n\r\n')
    .split(/--daradjat_[0-9a-f]+/)
    .filter((p) => p.includes('Content-Transfer-Encoding: base64'))
    .map((p) =>
      Buffer.from(
        p.split('\r\n\r\n')[1].replace(/\s+/g, ''),
        'base64',
      ).toString('utf8'),
    );
  return { head, get, text: parts[0], html: parts[1], mime };
}

/** Google is never contacted: GmailClient.send is replaced in every test. */
describe('EmailTransport (Gmail API)', () => {
  const saved: Record<string, string | undefined> = {};
  let gmail: GmailClient;
  let gmailSend: jest.SpyInstance;
  let logged: string[];

  beforeEach(() => {
    KEYS.forEach((k) => ((saved[k] = process.env[k]), delete process.env[k]));
    gmail = new GmailClient();
    gmailSend = jest.spyOn(gmail, 'send').mockResolvedValue('18c2f0d1a2b3c4d5');
    logged = [];
    jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation((line: any) => logged.push(String(line)));
  });
  afterEach(() => {
    KEYS.forEach((k) =>
      saved[k] === undefined
        ? delete process.env[k]
        : (process.env[k] = saved[k]),
    );
    jest.restoreAllMocks();
  });

  it('sends from the academy account to the teacher, with both versions of the message', async () => {
    configureGmail();
    await expect(new EmailTransport(gmail).send(message)).resolves.toBe(
      '18c2f0d1a2b3c4d5',
    );

    expect(gmailSend).toHaveBeenCalledTimes(1);
    const [credentials, sender] = gmailSend.mock.calls[0];
    expect(credentials).toEqual({
      clientId: 'client.apps.googleusercontent.com',
      clientSecret: 'FAKE-CLIENT-SECRET',
      refreshToken: '1//FAKE-REFRESH-TOKEN',
    });
    expect(sender).toBe('academy@gmail.com');

    const email = sent(gmailSend);
    expect(email.get('From')).toBe('"Daradjat Academy" <academy@gmail.com>');
    expect(email.get('To')).toBe('"Sara Benali" <teacher@example.com>');
    expect(email.get('Subject')).toBe('تذكير');
    expect(email.html).toBe('<p dir="rtl">مرحبا</p>');
    expect(email.text).toBe('مرحبا');
    // No test-mode marker on a real send.
    expect(email.get('X-Daradjat-Test-Original-Recipient')).toBeNull();
  });

  it('uses EMAIL_FROM_NAME as the display name of the academy address', async () => {
    configureGmail();
    process.env.EMAIL_FROM_NAME = 'أكاديمية درجات';
    await new EmailTransport(gmail).send(message);
    expect(sent(gmailSend).get('From')).toBe(
      'أكاديمية درجات <academy@gmail.com>',
    );
  });

  it('in test mode, Gmail receives the test address — never the teacher', async () => {
    configureGmail();
    process.env.EMAIL_REDIRECT_ALL_TO = 'owner@example.com';
    await new EmailTransport(gmail).send(message);

    const email = sent(gmailSend);
    expect(email.get('To')).toBe('owner@example.com');
    // The intended recipient appears only as diagnostics on the test copy.
    expect(email.get('Subject')).toBe('[TEST → teacher@example.com] تذكير');
    expect(email.get('X-Daradjat-Test-Original-Recipient')).toBe(
      'teacher@example.com',
    );
    // Nowhere else in the message is the teacher an addressee.
    expect(email.head).not.toMatch(/^(To|Cc|Bcc): .*teacher@example\.com/m);
  });

  it('in test mode Gmail gets exactly one addressee — no Cc, Bcc or Reply-To can be smuggled in', async () => {
    configureGmail();
    process.env.EMAIL_REDIRECT_ALL_TO = 'owner@example.com';
    await new EmailTransport(gmail).send({
      ...message,
      toName: 'Sara\r\nCc: spy@evil.example',
      subject: 'تذكير\r\nBcc: spy@evil.example\nReply-To: spy@evil.example',
    });

    const email = sent(gmailSend);
    const lines = email.head.split('\r\n');
    // Gmail takes its recipients from To, Cc and Bcc: only one of them exists.
    expect(lines.filter((l) => /^(To|Cc|Bcc|Reply-To):/i.test(l))).toEqual([
      'To: owner@example.com',
    ]);
    // The injected text stayed inside the (encoded) subject, on its one line.
    expect(lines.some((l) => /^(Cc|Bcc|Reply-To):/i.test(l))).toBe(false);
    expect(email.get('Subject')).toBe(
      '[TEST → teacher@example.com] تذكير Bcc: spy@evil.example Reply-To: spy@evil.example',
    );
  });

  it('refuses a recipient list or a display-name address before Gmail — in test mode too', async () => {
    configureGmail();
    for (const redirect of [undefined, 'owner@example.com']) {
      if (redirect) process.env.EMAIL_REDIRECT_ALL_TO = redirect;
      for (const to of [
        'teacher@example.com, other@example.com',
        'Sara <teacher@example.com>',
        'teacher@example.com\r\nBcc: spy@evil.example',
      ]) {
        await expect(
          new EmailTransport(gmail).send({ ...message, to }),
        ).rejects.toMatchObject({ permanent: true });
      }
    }
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it('test mode is read at every send: a retry after it is switched on goes to the test address', async () => {
    configureGmail();
    const transport = new EmailTransport(gmail);
    gmailSend.mockRejectedValueOnce(new EmailDeliveryError('503', false));
    await expect(transport.send(message)).rejects.toThrow('503');

    process.env.EMAIL_REDIRECT_ALL_TO = 'owner@example.com';
    await transport.send(message);

    expect(sent(gmailSend, 0).get('To')).toBe(
      '"Sara Benali" <teacher@example.com>',
    );
    expect(sent(gmailSend, 1).get('To')).toBe('owner@example.com');
  });

  it('with a malformed test address, sends nothing at all rather than falling back to the teacher', async () => {
    configureGmail();
    process.env.EMAIL_REDIRECT_ALL_TO = 'owner-at-example';
    await expect(new EmailTransport(gmail).send(message)).rejects.toThrow(
      'Invalid EMAIL_REDIRECT_ALL_TO',
    );
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it('refuses, permanently, while Gmail is not fully configured — and says what is missing', async () => {
    process.env.EMAIL_PROVIDER = 'gmail';
    process.env.GOOGLE_CLIENT_ID = 'client';
    const error = await new EmailTransport(gmail)
      .send(message)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailDeliveryError);
    expect(error).toMatchObject({
      permanent: true,
      message:
        'Email is not configured: GOOGLE_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_SENDER_EMAIL are not set',
    });
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it('passes Gmail failures on unchanged, for the outbox to retry or not', async () => {
    configureGmail();
    gmailSend.mockRejectedValue(
      new EmailDeliveryError(
        'Gmail rate limit reached — will retry later (429).',
        false,
      ),
    );
    await expect(new EmailTransport(gmail).send(message)).rejects.toMatchObject(
      { permanent: false },
    );
  });

  it('the "log" provider contacts nobody and logs only a masked address', async () => {
    process.env.EMAIL_PROVIDER = 'log';
    process.env.EMAIL_REDIRECT_ALL_TO = 'owner@example.com';
    await expect(new EmailTransport(gmail).send(message)).resolves.toBeNull();
    expect(gmailSend).not.toHaveBeenCalled();
    // Redirection applies to the log provider too.
    expect(logged).toEqual(['[log provider] email to o***@example.com']);
  });
});

describe('Gmail configuration', () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() =>
    KEYS.forEach((k) => ((saved[k] = process.env[k]), delete process.env[k])),
  );
  afterEach(() =>
    KEYS.forEach((k) =>
      saved[k] === undefined
        ? delete process.env[k]
        : (process.env[k] = saved[k]),
    ),
  );

  it('is off by default', () => {
    expect(emailConfig()).toMatchObject({
      provider: 'none',
      configured: false,
      gmail: null,
      sender: null,
    });
  });

  it('names every missing Gmail variable', () => {
    process.env.EMAIL_PROVIDER = 'gmail';
    expect(emailConfig().problem).toBe(
      'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_SENDER_EMAIL are not set',
    );
    configureGmail();
    delete process.env.GMAIL_SENDER_EMAIL;
    expect(emailConfig().problem).toBe('GMAIL_SENDER_EMAIL is not set');
    process.env.GMAIL_SENDER_EMAIL = 'academy@gmail.com';
    expect(emailConfig()).toMatchObject({
      configured: true,
      problem: null,
      sender: 'academy@gmail.com',
    });
  });

  it('keeps the credentials out of anything but the gmail field', () => {
    configureGmail();
    const { gmail, ...rest } = emailConfig();
    expect(gmail).not.toBeNull();
    expect(JSON.stringify(rest)).not.toMatch(
      /FAKE-CLIENT-SECRET|FAKE-REFRESH-TOKEN/,
    );
  });

  it('rejects the retired providers with a pointer to Gmail', () => {
    for (const retired of ['resend', 'brevo']) {
      process.env.EMAIL_PROVIDER = retired;
      expect(() => emailConfig()).toThrow(
        /no longer supported.*EMAIL_PROVIDER=gmail/,
      );
    }
    process.env.EMAIL_PROVIDER = 'smtp';
    expect(() => emailConfig()).toThrow('Invalid EMAIL_PROVIDER');
  });

  it('rejects a malformed sender or test address at once', () => {
    process.env.GMAIL_SENDER_EMAIL = 'Academy <academy@gmail.com>';
    expect(() => emailConfig()).toThrow('Invalid GMAIL_SENDER_EMAIL');
    delete process.env.GMAIL_SENDER_EMAIL;
    process.env.EMAIL_REDIRECT_ALL_TO = 'not an address';
    expect(() => emailConfig()).toThrow('Invalid EMAIL_REDIRECT_ALL_TO');
  });

  it('takes APP_PUBLIC_URL only as a plain http(s) address of the platform', () => {
    process.env.APP_PUBLIC_URL = 'https://academy.example.com/';
    expect(emailConfig().appUrl).toBe('https://academy.example.com');
    for (const bad of [
      'academy.example.com',
      'javascript:alert(1)',
      'https://user:pass@academy.example.com',
      'https://academy.example.com/?token=x',
    ]) {
      process.env.APP_PUBLIC_URL = bad;
      expect(() => emailConfig()).toThrow('Invalid APP_PUBLIC_URL');
    }
  });

  it.each([
    ['teacher@example.com', true],
    ['first.last+tag@mail.example.dz', true],
    ['not an address', false],
    ['teacher@', false],
    ['teacher@example', false],
    ['a@b.com, c@d.com', false],
    ['Name <teacher@example.com>', false],
  ])('%s is an email address: %s', (address, valid) => {
    expect(isEmailAddress(address)).toBe(valid);
  });
});
