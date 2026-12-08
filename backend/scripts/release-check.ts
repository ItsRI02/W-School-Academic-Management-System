import 'dotenv/config';
import type { Request } from 'express';
import { registrationConfig } from '../src/registration/registration.config';
import { spawnSync } from 'child_process';

// Read-only configuration check. It does not send mail, contact providers or alter data.
try {
  const request = {
    socket: { remoteAddress: '127.0.0.1' },
    headers: {},
  } as unknown as Request;
  const cfg = registrationConfig(request);
  console.log('Registration configuration: valid');
  console.log(
    'CAPTCHA:',
    cfg.test
      ? 'TEST KEYS — not bot protection'
      : 'Real keys configured (not verified with Cloudflare)',
  );
  console.log(
    'Email:',
    cfg.preview
      ? 'Local preview — no email sent'
      : 'Gmail configured (delivery not verified)',
  );
  console.log('Hostname:', cfg.hostname);
  console.log('Timezone:', process.env.ACADEMY_TIMEZONE || 'Europe/Warsaw');
  const poppler =
    spawnSync(process.env.PDFTOTEXT_PATH || 'pdftotext', ['-v'], {
      windowsHide: true,
    }).status === 0;
  console.log(
    'PDF extraction tool:',
    poppler ? 'available' : 'missing — install Poppler to run all PDF tests',
  );
  if (!poppler || cfg.test || cfg.preview) process.exitCode = 1;
  console.log(
    'This is a configuration check, not a live service or security certification.',
  );
} catch {
  console.error(
    'Registration configuration is invalid or incomplete. Check docs/live-services.md. No secrets printed.',
  );
  process.exitCode = 1;
}
