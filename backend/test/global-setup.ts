import 'dotenv/config';
import { execSync } from 'child_process';

/**
 * Jest globalSetup — runs once, in its own process, before any test file/worker.
 * Ensures the dedicated test database exists and has every migration applied.
 * Never touches DATABASE_URL (the dev/prod DB) — only DATABASE_URL_TEST.
 */
export default async function globalSetup() {
  const testUrl = process.env.DATABASE_URL_TEST;
  if (!testUrl) {
    throw new Error('DATABASE_URL_TEST is not set — see .env.');
  }
  if (!/\/academy_test(\?|$)/.test(testUrl)) {
    throw new Error(
      `DATABASE_URL_TEST does not look like a dedicated test database: "${testUrl}"`,
    );
  }

  execSync('npx prisma migrate deploy', {
    cwd: __dirname + '/..',
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: 'inherit',
  });
}
