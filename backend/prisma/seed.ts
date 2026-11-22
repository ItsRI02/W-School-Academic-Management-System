import 'dotenv/config';

import { PrismaClient, UserRole } from '../generated/prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Starting seed...');

  // -------------------------
  // SUPER ADMIN CREDENTIALS
  // -------------------------
  // Read-only from the environment — never hardcoded, since this file lives
  // in a public GitHub repo. Validated before any database write, and with
  // no default fallback, so a missing/empty variable fails loudly instead
  // of silently seeding a guessable or empty password.
  const rawEmail = process.env.SEED_ADMIN_EMAIL;
  const rawPassword = process.env.SEED_ADMIN_PASSWORD;

  if (!rawEmail || !rawPassword) {
    const missing: string[] = [];
    if (!rawEmail) missing.push('SEED_ADMIN_EMAIL');
    if (!rawPassword) missing.push('SEED_ADMIN_PASSWORD');
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}. ` +
        'Set them before running the seed — no default credentials are used.',
    );
  }

  const superAdminEmail = rawEmail;
  const superAdminPassword = await bcrypt.hash(rawPassword, 10);

  // -------------------------
  // SUPER ADMIN
  // -------------------------
  await prisma.user.upsert({
    where: {
      email: superAdminEmail,
    },
    update: {
      passwordHash: superAdminPassword,
      role: UserRole.SUPER_ADMIN,
      branchId: null,
      isActive: true,
    },
    create: {
      firstName: 'Super',
      lastName: 'Admin',
      email: superAdminEmail,
      passwordHash: superAdminPassword,
      role: UserRole.SUPER_ADMIN,
      branchId: null,
      isActive: true,
    },
  });

  console.log('✅ Seed completed successfully');
  console.log('');
  console.log('Super Admin:');
  console.log('Email:', superAdminEmail);
}

main()
  .catch((error) => {
    console.error('❌ Seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });