import 'dotenv/config';

if (!process.env.DATABASE_URL_TEST) {
  throw new Error(
    'DATABASE_URL_TEST is not set. Integration/e2e tests refuse to run without an isolated test database ' +
      '— set it in .env (see .env for the convention).',
  );
}

if (!/\/academy_test(\?|$)/.test(process.env.DATABASE_URL_TEST)) {
  throw new Error(
    `DATABASE_URL_TEST does not look like a dedicated test database ("${process.env.DATABASE_URL_TEST}"). ` +
      'Refusing to run — this guard exists specifically to stop tests from ever touching the dev/prod DB.',
  );
}

// يُعاد توجيه PrismaService (الذي يبني PrismaClient الخاص به من env("DATABASE_URL")) نحو قاعدة الاختبار
// قبل أن يُحمَّل أي موديول من التطبيق — هذا الملف يعمل كـ Jest setupFiles، ويُنفَّذ قبل استيراد ملفات الاختبار.
process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
process.env.NODE_ENV = 'test';

// .env may hold the real Gmail credentials of the academy account. No test may ever
// use them: email starts switched off ("none"), and a test that needs a provider sets
// its own fake values (and replaces GmailClient). The keys are blanked rather than
// deleted because ConfigModule copies .env into process.env for absent keys only.
for (const key of [
  'EMAIL_PROVIDER',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GMAIL_REFRESH_TOKEN',
  'GMAIL_SENDER_EMAIL',
  'GOOGLE_REDIRECT_URI',
  'EMAIL_FROM_NAME',
  'EMAIL_REDIRECT_ALL_TO',
  'EMAIL_MAX_ATTEMPTS',
  'APP_PUBLIC_URL',
]) {
  process.env[key] = '';
}
