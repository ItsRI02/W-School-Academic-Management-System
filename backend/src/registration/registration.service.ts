import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EmailTransport, EmailMessage } from '../notifications/email.transport';
import { RegistrationConfig, verifyCaptcha } from './registration.config';
import {
  LEVELS,
  emailValue,
  objectBody,
  parseApplication,
  UploadedCv,
  validateCv,
} from './registration.validation';
import { academyNow } from '../common/academy-time.util';
const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const tokenPair = () => {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    hash: digest(token),
    expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
  };
};
const accepted = {
  message:
    'If this email is eligible, a verification message will be sent. Check your inbox or use Resend verification.',
};
const dataDir = () => join(process.cwd(), 'private-registration');
@Injectable()
export class RegistrationService {
  private readonly logger = new Logger(RegistrationService.name);
  constructor(
    private readonly db: PrismaService,
    private readonly email: EmailTransport,
  ) {}
  async options(cfg: RegistrationConfig) {
    const [branches, subjects] = await Promise.all([
      this.db.branch.findMany({
        where: { isActive: true, isDeleted: false },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.db.subject.findMany({
        where: { isActive: true, isDeleted: false },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      branches,
      subjects,
      educationLevels: LEVELS,
      siteKey: cfg.siteKey,
      today: academyNow().date.toISOString().slice(0, 10),
    };
  }
  async send(cfg: RegistrationConfig, message: EmailMessage) {
    if (!cfg.preview) return this.email.send(message);
    // Explicit localhost-only mode. Files are private and ignored by Git.
    const dir = join(dataDir(), 'mail-preview');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(
      join(dir, `${Date.now()}-${randomUUID()}.txt`),
      `To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n`,
      { mode: 0o600, flag: 'wx' },
    );
    return null;
  }
  private async verificationEmail(
    cfg: RegistrationConfig,
    id: string,
    email: string,
    token: string,
    hash: string,
  ) {
    const link = `${cfg.url}/verify-email.html#token=${encodeURIComponent(token)}`;
    let status: 'SENT' | 'FAILED' = 'SENT';
    try {
      await this.send(cfg, {
        to: email,
        subject: 'W School — Verify your email',
        text: `Confirm your W School registration:\n${link}\nThis link expires in 24 hours. If you did not apply, ignore this message.`,
        html: `<p>Confirm your W School registration:</p><p><a href="${link.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">Verify email</a></p><p>This link expires in 24 hours. If you did not apply, ignore this message.</p>`,
      });
    } catch {
      status = 'FAILED';
      this.logger.warn('Registration verification delivery failed.');
    }
    await this.db.registrationRequest.updateMany({
      where: {
        id,
        emailVerificationTokenHash: hash,
        status: 'AWAITING_EMAIL_VERIFICATION',
      },
      data: { verificationEmailStatus: status },
    });
  }
  async submit(
    role: 'STUDENT' | 'TEACHER',
    body: unknown,
    cfg: RegistrationConfig,
    file?: UploadedCv,
  ) {
    const parsed = parseApplication(role, body);
    const cv = role === 'TEACHER' ? validateCv(file) : undefined;
    await verifyCaptcha(parsed.captchaToken, cfg);
    const data = parsed.data;
    const [
      branch,
      subjectCount,
      existingUser,
      existingRequest,
      existingTeacher,
    ] = await Promise.all([
      this.db.branch.findFirst({
        where: { id: data.branchId, isActive: true, isDeleted: false },
        select: { id: true },
      }),
      this.db.subject.count({
        where: {
          id: { in: parsed.subjectIds },
          isActive: true,
          isDeleted: false,
        },
      }),
      this.db.user.findFirst({
        where: { email: { equals: data.email, mode: 'insensitive' } },
        select: { id: true },
      }),
      this.db.registrationRequest.findFirst({
        where: { email: data.email, status: { not: 'DENIED' } },
        select: { id: true },
      }),
      this.db.teacher.findFirst({
        where: {
          email: { equals: data.email, mode: 'insensitive' },
          isDeleted: false,
        },
        select: { id: true },
      }),
    ]);
    if (!branch || subjectCount !== parsed.subjectIds.length)
      throw new BadRequestException(
        'Select an active branch and valid subjects.',
      );
    if (existingUser || existingRequest || existingTeacher) return accepted;
    const pair = tokenPair();
    const storageKey = cv ? `${randomUUID()}.pdf` : undefined;
    const path = storageKey ? join(dataDir(), 'cv', storageKey) : undefined;
    if (cv && path) {
      try {
        await mkdir(join(dataDir(), 'cv'), { recursive: true, mode: 0o700 });
        await writeFile(path, cv.buffer, { flag: 'wx', mode: 0o600 });
      } catch {
        throw new ServiceUnavailableException(
          'CV storage is unavailable. Try again.',
        );
      }
    }
    let row: { id: string };
    try {
      row = await this.db.registrationRequest.create({
        data: {
          ...data,
          applicantRole: role,
          cvStorageKey: storageKey,
          cvOriginalName:
            cv?.originalname
              .split(/[\\/]/)
              .pop()
              ?.replace(/[\x00-\x1f\x7f]/g, '')
              .slice(0, 180) || undefined,
          cvSizeBytes: cv?.size,
          emailVerificationTokenHash: pair.hash,
          emailVerificationExpiresAt: pair.expires,
          subjects: {
            create: parsed.subjectIds.map((subjectId) => ({ subjectId })),
          },
        },
        select: { id: true },
      });
    } catch (e) {
      if (path) await unlink(path).catch(() => undefined);
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        return accepted;
      throw e;
    }
    await this.verificationEmail(
      cfg,
      row.id,
      data.email,
      pair.token,
      pair.hash,
    );
    return accepted;
  }
  async resend(body: unknown, cfg: RegistrationConfig) {
    const b = objectBody(body, ['email', 'captchaToken']);
    const email = emailValue(b.email);
    if (
      typeof b.captchaToken !== 'string' ||
      !b.captchaToken ||
      b.captchaToken.length > 2048
    )
      throw new BadRequestException('Complete CAPTCHA.');
    await verifyCaptcha(b.captchaToken, cfg);
    const row = await this.db.registrationRequest.findFirst({
      where: {
        email,
        status: 'AWAITING_EMAIL_VERIFICATION',
        updatedAt: { lt: new Date(Date.now() - 120_000) },
      },
      select: { id: true, updatedAt: true },
    });
    if (!row) return accepted;
    const pair = tokenPair();
    const updated = await this.db.registrationRequest.updateMany({
      where: {
        id: row.id,
        status: 'AWAITING_EMAIL_VERIFICATION',
        updatedAt: row.updatedAt,
      },
      data: {
        emailVerificationTokenHash: pair.hash,
        emailVerificationExpiresAt: pair.expires,
        verificationEmailStatus: 'PENDING',
      },
    });
    if (updated.count)
      await this.verificationEmail(cfg, row.id, email, pair.token, pair.hash);
    return accepted;
  }
  async verify(body: unknown, cfg: RegistrationConfig) {
    const b = objectBody(body, ['token']);
    if (typeof b.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(b.token))
      throw new BadRequestException('Invalid or expired verification link.');
    const hash = digest(b.token);
    const row = await this.db.registrationRequest.findUnique({
      where: { emailVerificationTokenHash: hash },
      select: { id: true, email: true },
    });
    if (!row)
      throw new BadRequestException('Invalid or expired verification link.');
    const now = new Date();
    const result = await this.db.registrationRequest.updateMany({
      where: {
        id: row.id,
        status: 'AWAITING_EMAIL_VERIFICATION',
        emailVerificationTokenHash: hash,
        emailVerificationExpiresAt: { gt: now },
      },
      data: {
        status: 'PENDING',
        emailVerifiedAt: now,
        emailVerificationTokenHash: null,
        emailVerificationExpiresAt: null,
        verificationEmailStatus: 'SENT',
      },
    });
    if (!result.count)
      throw new BadRequestException('Invalid or expired verification link.');
    try {
      await this.send(cfg, {
        to: row.email,
        subject: 'W School — Registration received',
        text: 'Your email is verified. Your application is awaiting administrator approval. No login account has been created yet.',
        html: '<p>Your email is verified. Your application is awaiting administrator approval. No login account has been created yet.</p>',
      });
    } catch {
      this.logger.warn('Registration confirmation delivery failed.');
    }
    return {
      message:
        'Email verified. Your registration is awaiting administrator approval.',
    };
  }
}
