import 'dotenv/config';
import { emailConfig } from '../src/notifications/email.config';
import { EmailTransport } from '../src/notifications/email.transport';
import { GmailClient } from '../src/notifications/gmail.client';

// Explicit operator action. Only send a harmless diagnostic to the authorized sender.
async function main() {
  const cfg = emailConfig();
  if (
    cfg.provider !== 'gmail' ||
    !cfg.configured ||
    !cfg.sender ||
    !cfg.gmail ||
    cfg.redirectAllTo
  ) {
    throw new Error('Gmail is not configured for direct delivery');
  }
  await new EmailTransport(new GmailClient()).send({
    to: cfg.sender,
    subject: 'W School — Gmail connectivity test',
    text: 'W School successfully submitted this diagnostic email to Gmail. No account credentials or student data are included.',
    html: '<p>W School successfully submitted this diagnostic email to Gmail. No account credentials or student data are included.</p>',
  });
  console.log(
    'Gmail accepted the diagnostic message. Check the authorized account inbox and Sent folder.',
  );
}
main().catch(() => {
  console.error(
    'Gmail test failed. Check OAuth authorization, sender address and provider configuration. No secrets printed.',
  );
  process.exitCode = 1;
});
