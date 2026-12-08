import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { readFile } from 'fs/promises';
import { join } from 'path';
import {
  Prisma,
  RegistrationStatus,
  RegistrationApplicantRole,
  UserRole,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { RegistrationConfig } from './registration.config';
import { RegistrationService } from './registration.service';
import { ageOn, emailValue, objectBody } from './registration.validation';
import { academyNow } from '../common/academy-time.util';

// Deliberately exclude verification hashes, password hashes and private storage paths.
const applicationFields = {
  id: true,
  applicantRole: true,
  status: true,
  email: true,
  firstName: true,
  lastName: true,
  dateOfBirth: true,
  address: true,
  phone: true,
  branchId: true,
  branch: { select: { id: true, name: true } },
  educationLevel: true,
  discoverySource: true,
  guardianFirstName: true,
  guardianLastName: true,
  guardianPhone: true,
  guardianEmail: true,
  guardianRelationship: true,
  teachingExperience: true,
  cvOriginalName: true,
  cvSizeBytes: true,
  subjects: { select: { subject: { select: { id: true, name: true } } } },
  emailVerifiedAt: true,
  reviewedAt: true,
  reviewedById: true,
  decisionNote: true,
  decisionEmailStatus: true,
  approvedUserId: true,
  createdAt: true,
  approvedUser: {
    select: {
      accountActivation: {
        select: {
          mustChangePassword: true,
          expiresAt: true,
          emailStatus: true,
        },
      },
    },
  },
} satisfies Prisma.RegistrationRequestSelect;
const password = () => `Ws!${randomBytes(24).toString('base64url')}9`;
const expiration = () => new Date(Date.now() + 86_400_000);
const conflict = () =>
  new ConflictException(
    'The record changed or an account already exists. Refresh and review again.',
  );
const dbError = (err: unknown): never => {
  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    ['P2002', 'P2034'].includes(err.code)
  )
    throw conflict();
  throw err;
};
@Injectable()
export class ReviewService {
  constructor(
    private readonly db: PrismaService,
    private readonly registration: RegistrationService,
  ) {}
  private async scope(actor: AuthUser, db: Prisma.TransactionClient = this.db) {
    if (actor.role === UserRole.SUPER_ADMIN) return {};
    if (actor.role !== UserRole.ADMIN || !actor.branchId)
      throw new ForbiddenException();
    const active = await db.branch.findFirst({
      where: { id: actor.branchId, isActive: true, isDeleted: false },
      select: { id: true },
    });
    if (!active) throw new ForbiddenException('Your branch is inactive.');
    return { branchId: actor.branchId };
  }
  private paging(page?: string) {
    if (page !== undefined && typeof page !== 'string')
      throw new BadRequestException('Invalid page.');
    const p = Number(page ?? '1');
    if (!Number.isSafeInteger(p) || p < 1 || p > 10000)
      throw new BadRequestException('Invalid page.');
    return p;
  }
  async list(
    actor: AuthUser,
    status?: string,
    page?: string,
    applicantRole?: string,
  ) {
    const p = this.paging(page);
    if (
      status &&
      !Object.values(RegistrationStatus).includes(status as RegistrationStatus)
    )
      throw new BadRequestException('Invalid status.');
    if (
      applicantRole !== undefined &&
      !Object.values(RegistrationApplicantRole).includes(
        applicantRole as RegistrationApplicantRole,
      )
    )
      throw new BadRequestException('Invalid applicant role.');
    const where = {
      ...(await this.scope(actor)),
      ...(status ? { status: status as RegistrationStatus } : {}),
      ...(applicantRole
        ? { applicantRole: applicantRole as RegistrationApplicantRole }
        : {}),
    };
    const [data, total] = await Promise.all([
      this.db.registrationRequest.findMany({
        where,
        select: {
          id: true,
          applicantRole: true,
          status: true,
          firstName: true,
          lastName: true,
          email: true,
          branch: { select: { name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (p - 1) * 25,
        take: 25,
      }),
      this.db.registrationRequest.count({ where }),
    ]);
    return { data, total, page: p, limit: 25 };
  }
  async detail(actor: AuthUser, id: string) {
    const row = await this.db.registrationRequest.findFirst({
      where: { id, ...(await this.scope(actor)) },
      select: applicationFields,
    });
    if (!row) throw new NotFoundException('Registration request not found.');
    return row;
  }
  async cv(actor: AuthUser, id: string) {
    const row = await this.db.registrationRequest.findFirst({
      where: { id, ...(await this.scope(actor)) },
      select: { cvStorageKey: true },
    });
    if (!row?.cvStorageKey || !/^[a-f0-9-]{36}\.pdf$/i.test(row.cvStorageKey))
      throw new NotFoundException('CV not found.');
    try {
      return await readFile(
        join(process.cwd(), 'private-registration', 'cv', row.cvStorageKey),
      );
    } catch {
      throw new NotFoundException('CV file not found.');
    }
  }
  private async ensureEmailFree(tx: Prisma.TransactionClient, email: string) {
    if (
      await tx.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true },
      })
    )
      throw new ConflictException('An account already uses this email.');
  }
  private async activeBranch(tx: Prisma.TransactionClient, id: string) {
    const b = await tx.branch.findFirst({
      where: { id, isActive: true, isDeleted: false },
      select: { id: true },
    });
    if (!b) throw new BadRequestException('The selected branch is inactive.');
  }
  private async createAccount(
    tx: Prisma.TransactionClient,
    profile: {
      firstName: string;
      lastName: string;
      email: string;
      branchId: string;
      role: 'STUDENT' | 'TEACHER';
    },
    hash: string,
  ) {
    await this.ensureEmailFree(tx, profile.email);
    return tx.user.create({
      data: {
        ...profile,
        passwordHash: hash,
        accountActivation: {
          create: {
            expiresAt: expiration(),
            emailStatus: 'SENDING',
            emailAttempts: 1,
          },
        },
      },
      select: { id: true, email: true },
    });
  }
  private async deliver(
    cfg: RegistrationConfig,
    user: { id: string; email: string },
    secret: string,
    requestId?: string,
    attempt = 1,
  ) {
    let status: 'SENT' | 'FAILED' = 'SENT';
    try {
      await this.registration.send(cfg, {
        to: user.email,
        subject: 'W School — Your account is ready',
        text: `Your W School account is ready.\nEmail: ${user.email}\nTemporary password: ${secret}\nSign in at ${cfg.url}/index.html\nChange your password at first login. The temporary password expires after 24 hours. Use only the most recent credentials email.`,
        html: `<p>Your W School account is ready.</p><p>Temporary password: <strong>${secret}</strong></p><p>Sign in at ${cfg.url.replace(/&/g, '&amp;').replace(/</g, '&lt;')}/index.html using the email address that received this message. Change your password at first login. Temporary credentials expire after 24 hours.</p>`,
      });
    } catch {
      status = 'FAILED';
    }
    await this.db.$transaction(async (tx) => {
      const updated = await tx.accountActivation.updateMany({
        where: {
          userId: user.id,
          emailStatus: 'SENDING',
          emailAttempts: attempt,
        },
        data: {
          emailStatus: status,
          emailSentAt: status === 'SENT' ? new Date() : null,
          lastDeliveryError:
            status === 'FAILED'
              ? 'Email delivery failed. Regenerate credentials to retry.'
              : null,
        },
      });
      if (updated.count && requestId)
        await tx.registrationRequest.updateMany({
          where: { id: requestId, approvedUserId: user.id },
          data: { decisionEmailStatus: status },
        });
    });
    return { userId: user.id, emailStatus: status };
  }
  async approve(actor: AuthUser, id: string, cfg: RegistrationConfig) {
    const secret = password(),
      hash = await bcrypt.hash(secret, 12);
    let user: { id: string; email: string };
    try {
      user = await this.db.$transaction(
        async (tx) => {
          const row = await tx.registrationRequest.findFirst({
            where: { id, ...(await this.scope(actor, tx)) },
            include: { subjects: true },
          });
          if (!row)
            throw new NotFoundException('Registration request not found.');
          if (row.status !== 'PENDING' || !row.emailVerifiedAt)
            throw new ConflictException(
              'Only verified pending requests can be approved.',
            );
          await this.activeBranch(tx, row.branchId);
          if (
            await tx.teacher.findFirst({
              where: {
                email: { equals: row.email, mode: 'insensitive' },
                isDeleted: false,
              },
              select: { id: true },
            })
          )
            throw new ConflictException(
              'A teacher profile already uses this email. Review the existing record.',
            );
          const account = await this.createAccount(
            tx,
            {
              firstName: row.firstName,
              lastName: row.lastName,
              email: emailValue(row.email),
              branchId: row.branchId,
              role: row.applicantRole,
            },
            hash,
          );
          if (row.applicantRole === 'STUDENT') {
            if (!row.educationLevel)
              throw new BadRequestException('Missing education level.');
            const minor =
              ageOn(
                row.dateOfBirth.toISOString().slice(0, 10),
                academyNow().date.toISOString().slice(0, 10),
              ) < 18;
            const hasGuardian = Boolean(
              row.guardianFirstName &&
              row.guardianLastName &&
              row.guardianPhone &&
              row.guardianRelationship,
            );
            if (minor && !hasGuardian)
              throw new BadRequestException(
                'Guardian information is required.',
              );
            // Existing students should be linked explicitly by an administrator, not silently duplicated.
            if (
              await tx.student.findFirst({
                where: {
                  branchId: row.branchId,
                  isDeleted: false,
                  firstName: { equals: row.firstName, mode: 'insensitive' },
                  lastName: { equals: row.lastName, mode: 'insensitive' },
                  dateOfBirth: row.dateOfBirth,
                },
                select: { id: true },
              })
            )
              throw new ConflictException(
                'A matching student record exists. Review it and use existing student activation instead.',
              );
            const branch = await tx.branch.update({
              where: { id: row.branchId },
              data: { studentSequence: { increment: 1 } },
              select: { code: true, studentSequence: true },
            });
            const student = await tx.student.create({
              data: {
                userId: account.id,
                branchId: row.branchId,
                studentCode: `STU_${branch.code}_${String(branch.studentSequence).padStart(4, '0')}`,
                firstName: row.firstName,
                lastName: row.lastName,
                dateOfBirth: row.dateOfBirth,
                address: row.address,
                studentPhone: row.phone,
                guardianPhone: row.guardianPhone,
                educationLevel: row.educationLevel,
                discoverySource: row.discoverySource,
              },
              select: { id: true },
            });
            if (hasGuardian)
              await tx.studentGuardian.create({
                data: {
                  student: { connect: { id: student.id } },
                  relationship: row.guardianRelationship!,
                  isPrimary: true,
                  guardian: {
                    create: {
                      firstName: row.guardianFirstName!,
                      lastName: row.guardianLastName!,
                      phone: row.guardianPhone!,
                      email: row.guardianEmail,
                    },
                  },
                },
              });
          } else {
            const ids = row.subjects.map((s) => s.subjectId);
            if (
              !row.cvStorageKey ||
              !row.teachingExperience ||
              !ids.length ||
              (await tx.subject.count({
                where: { id: { in: ids }, isActive: true, isDeleted: false },
              })) !== ids.length
            )
              throw new BadRequestException(
                'Teacher application is incomplete or its subjects are inactive.',
              );
            await tx.teacher.create({
              data: {
                userId: account.id,
                branchId: row.branchId,
                firstName: row.firstName,
                lastName: row.lastName,
                email: row.email,
                phone: row.phone,
                dateOfBirth: row.dateOfBirth,
                address: row.address,
                teachingExperience: row.teachingExperience,
                subjects: { create: ids.map((subjectId) => ({ subjectId })) },
              },
            });
          }
          // PostgreSQL checks the review-state constraint on each statement.
          // Set APPROVED and its required account link together. The conditional
          // update and serializable transaction roll back a lost approval race.
          const claimed = await tx.registrationRequest.updateMany({
            where: {
              id,
              status: 'PENDING',
              emailVerifiedAt: { not: null },
              approvedUserId: null,
            },
            data: {
              status: 'APPROVED',
              approvedUserId: account.id,
              reviewedById: actor.userId,
              reviewedAt: new Date(),
              decisionEmailStatus: 'SENDING',
            },
          });
          if (!claimed.count) throw conflict();
          return account;
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          timeout: 15000,
        },
      );
    } catch (err) {
      return dbError(err);
    }
    return {
      status: 'APPROVED',
      ...(await this.deliver(cfg, user, secret, id)),
    };
  }
  async deny(
    actor: AuthUser,
    id: string,
    body: unknown,
    cfg: RegistrationConfig,
  ) {
    const b = objectBody(body, ['note']);
    if (
      b.note !== undefined &&
      (typeof b.note !== 'string' || b.note.length > 1000)
    )
      throw new BadRequestException('Decision note is too long.');
    const row = await this.db.registrationRequest.findFirst({
      where: { id, ...(await this.scope(actor)) },
      select: { id: true, email: true },
    });
    if (!row) throw new NotFoundException('Registration request not found.');
    const changed = await this.db.registrationRequest.updateMany({
      where: { id, status: 'PENDING', emailVerifiedAt: { not: null } },
      data: {
        status: 'DENIED',
        reviewedById: actor.userId,
        reviewedAt: new Date(),
        decisionNote: typeof b.note === 'string' ? b.note.trim() : null,
        decisionEmailStatus: 'SENDING',
      },
    });
    if (!changed.count) throw conflict();
    let status: 'SENT' | 'FAILED' = 'SENT';
    try {
      await this.registration.send(cfg, {
        to: row.email,
        subject: 'W School — Registration decision',
        text: 'Your registration was not approved. Please contact the school administration if you have questions.',
        html: '<p>Your registration was not approved. Please contact the school administration if you have questions.</p>',
      });
    } catch {
      status = 'FAILED';
    }
    await this.db.registrationRequest.update({
      where: { id },
      data: { decisionEmailStatus: status },
    });
    return { status: 'DENIED', emailStatus: status };
  }
  async existingStudents(actor: AuthUser, search?: string, page?: string) {
    if (search !== undefined && typeof search !== 'string')
      throw new BadRequestException('Invalid search.');
    const p = this.paging(page),
      q = (search || '').trim().slice(0, 100);
    const where: Prisma.StudentWhereInput = {
      ...(await this.scope(actor)),
      isDeleted: false,
      ...(q
        ? {
            OR: [
              { firstName: { contains: q, mode: 'insensitive' } },
              { lastName: { contains: q, mode: 'insensitive' } },
              { studentCode: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      this.db.student.findMany({
        where,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          studentCode: true,
          branch: { select: { name: true } },
          user: {
            select: {
              id: true,
              email: true,
              accountActivation: {
                select: {
                  mustChangePassword: true,
                  emailStatus: true,
                  expiresAt: true,
                },
              },
            },
          },
        },
        orderBy: [{ lastName: 'asc' }, { id: 'asc' }],
        skip: (p - 1) * 25,
        take: 25,
      }),
      this.db.student.count({ where }),
    ]);
    return { data, total, page: p, limit: 25 };
  }
  async activateStudent(
    actor: AuthUser,
    id: string,
    body: unknown,
    cfg: RegistrationConfig,
  ) {
    const b = objectBody(body, ['email']);
    const email = emailValue(b.email);
    const secret = password(),
      hash = await bcrypt.hash(secret, 12);
    let user: { id: string; email: string };
    try {
      user = await this.db.$transaction(
        async (tx) => {
          const s = await tx.student.findFirst({
            where: { id, isDeleted: false, ...(await this.scope(actor, tx)) },
          });
          if (!s) throw new NotFoundException('Student not found.');
          if (s.userId)
            throw new ConflictException('This student already has an account.');
          await this.activeBranch(tx, s.branchId);
          if (
            await tx.teacher.findFirst({
              where: {
                email: { equals: email, mode: 'insensitive' },
                isDeleted: false,
              },
              select: { id: true },
            })
          )
            throw new ConflictException(
              'This email belongs to a teacher profile.',
            );
          if (
            await tx.registrationRequest.findFirst({
              where: { email, status: { not: 'DENIED' } },
              select: { id: true },
            })
          )
            throw new ConflictException(
              'An application uses this email. Review and resolve it first.',
            );
          const account = await this.createAccount(
            tx,
            {
              firstName: s.firstName,
              lastName: s.lastName,
              email,
              branchId: s.branchId,
              role: 'STUDENT',
            },
            hash,
          );
          const result = await tx.student.updateMany({
            where: { id, userId: null, isDeleted: false },
            data: { userId: account.id },
          });
          if (!result.count) throw conflict();
          return account;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (err) {
      return dbError(err);
    }
    return this.deliver(cfg, user, secret);
  }
  async reissue(actor: AuthUser, userId: string, cfg: RegistrationConfig) {
    const secret = password(),
      hash = await bcrypt.hash(secret, 12);
    let result: {
      id: string;
      email: string;
      approvedRegistration: { id: string } | null;
      attempt: number;
    };
    try {
      result = await this.db.$transaction(
        async (tx) => {
          const user = await tx.user.findFirst({
            where: {
              id: userId,
              isDeleted: false,
              isActive: true,
              role: { in: ['STUDENT', 'TEACHER'] },
              ...(await this.scope(actor, tx)),
            },
            include: {
              accountActivation: true,
              student: true,
              teacher: true,
              approvedRegistration: { select: { id: true } },
            },
          });
          if (!user || !user.branchId)
            throw new NotFoundException('Account not found.');
          await this.activeBranch(tx, user.branchId);
          if (
            user.role === 'STUDENT'
              ? !user.student ||
                user.student.isDeleted ||
                user.student.branchId !== user.branchId
              : !user.teacher ||
                user.teacher.isDeleted ||
                !user.teacher.isActive ||
                user.teacher.branchId !== user.branchId
          )
            throw new ForbiddenException('Academic profile is inactive.');
          const a = user.accountActivation;
          if (!a?.mustChangePassword)
            throw new ConflictException(
              'This account has already completed activation.',
            );
          if (
            a.emailStatus === 'SENDING' &&
            Date.now() - a.updatedAt.getTime() < 300_000
          )
            throw new ConflictException(
              'Email delivery is in progress. Try again later.',
            );
          if (
            a.emailStatus === 'SENT' &&
            Date.now() - a.issuedAt.getTime() < 60_000
          )
            throw new ConflictException(
              'Wait one minute before regenerating credentials.',
            );
          const claimed = await tx.accountActivation.updateMany({
            where: { userId, mustChangePassword: true, updatedAt: a.updatedAt },
            data: {
              issuedAt: new Date(),
              expiresAt: expiration(),
              emailStatus: 'SENDING',
              emailAttempts: { increment: 1 },
              emailSentAt: null,
              lastDeliveryError: null,
            },
          });
          if (!claimed.count) throw conflict();
          await tx.user.update({
            where: { id: userId },
            data: { passwordHash: hash, tokenVersion: { increment: 1 } },
          });
          await tx.refreshToken.updateMany({
            where: { userId, revokedAt: null },
            data: { revokedAt: new Date() },
          });
          if (user.approvedRegistration)
            await tx.registrationRequest.update({
              where: { id: user.approvedRegistration.id },
              data: { decisionEmailStatus: 'SENDING' },
            });
          return {
            id: user.id,
            email: user.email,
            approvedRegistration: user.approvedRegistration,
            attempt: a.emailAttempts + 1,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (err) {
      return dbError(err);
    }
    return this.deliver(
      cfg,
      result,
      secret,
      result.approvedRegistration?.id,
      result.attempt,
    );
  }
}
