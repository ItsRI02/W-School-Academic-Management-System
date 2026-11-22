import {
  closeTestApp,
  createTestApp,
  TestApp,
} from '../helpers/test-app.helper';
import { resetDatabase } from '../helpers/reset-db';
import { emailConfig } from '../../src/notifications/email.config';
import { GmailClient } from '../../src/notifications/gmail.client';
import { NotificationsService } from '../../src/notifications/notifications.service';

/**
 * The developer's .env may hold the real Gmail credentials of the academy
 * account. test/env-setup.ts blanks every email variable before any test runs;
 * this proves it, including after the whole app (and ConfigModule, which reads
 * .env again) has booted — so a test that forgets to configure email sends nothing.
 */
describe('Email is switched off for every test (e2e)', () => {
  const KEYS = [
    'EMAIL_PROVIDER',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'GMAIL_REFRESH_TOKEN',
    'GMAIL_SENDER_EMAIL',
    'EMAIL_REDIRECT_ALL_TO',
    'APP_PUBLIC_URL',
  ];
  let testApp: TestApp;
  let gmailSend: jest.SpyInstance;

  beforeAll(async () => {
    // Any call reaching the real client fails the test instead of reaching Google.
    gmailSend = jest
      .spyOn(GmailClient.prototype, 'send')
      .mockRejectedValue(new Error('Gmail must never be called here'));
    testApp = await createTestApp();
    await resetDatabase(testApp.prisma);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await closeTestApp(testApp);
  });

  it('no email variable from .env survives into a test, even after the app has booted', () => {
    for (const key of KEYS) expect(process.env[key]).toBe('');
    expect(emailConfig()).toMatchObject({
      provider: 'none',
      configured: false,
      gmail: null,
      sender: null,
      redirectAllTo: null,
      appUrl: null,
    });
  });

  it('an email queued by a test that configured nothing is skipped, never sent', async () => {
    const outbox = testApp.app.get(NotificationsService);
    await outbox.enqueue(testApp.prisma, [
      {
        type: 'EMAIL_TEST',
        dedupeKey: 'safety:unconfigured',
        recipientEmail: 'teacher@daradjat.test',
        data: {},
      },
    ]);

    await outbox.processPending();

    expect(gmailSend).not.toHaveBeenCalled();
    expect(
      await testApp.prisma.notification.findUniqueOrThrow({
        where: { dedupeKey: 'safety:unconfigured' },
      }),
    ).toMatchObject({
      status: 'SKIPPED',
      lastError: 'Email is not configured: EMAIL_PROVIDER is not set',
    });
  });
});
