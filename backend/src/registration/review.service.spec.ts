import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { ReviewService } from './review.service';
import { PrismaService } from '../prisma/prisma.service';
import { RegistrationService } from './registration.service';
import { RegistrationConfig } from './registration.config';
import { AuthUser } from '../auth/types/auth-user.type';
import { UserRole } from '../../generated/prisma/client';
const cfg: RegistrationConfig = {
  siteKey: 'site',
  secret: 'secret',
  test: false,
  preview: false,
  url: 'https://school.example.com',
  hostname: 'school.example.com',
};
const admin: AuthUser = {
  userId: 'admin',
  role: UserRole.ADMIN,
  branchId: 'b1',
  email: 'admin@example.com',
};
const superAdmin: AuthUser = {
  ...admin,
  role: UserRole.SUPER_ADMIN,
  branchId: null,
};
const applicant = {
  id: 'r1',
  applicantRole: 'STUDENT',
  status: 'PENDING',
  emailVerifiedAt: new Date(),
  email: 'student@example.com',
  branchId: 'b1',
  firstName: 'Alex',
  lastName: 'Smith',
  dateOfBirth: new Date('2000-01-01'),
  address: 'Warsaw',
  phone: '+48123456789',
  educationLevel: 'BACHELOR',
  subjects: [],
};
describe('V3 registration review', () => {
  let db: any, mail: any, service: ReviewService;
  beforeEach(() => {
    db = {
      branch: {
        findFirst: jest.fn().mockResolvedValue({ id: 'b1' }),
        update: jest
          .fn()
          .mockResolvedValue({ code: 'WAW', studentSequence: 7 }),
      },
      registrationRequest: {
        findFirst: jest.fn().mockResolvedValue(applicant),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      user: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest
          .fn()
          .mockResolvedValue({ id: 'u1', email: applicant.email }),
        update: jest.fn().mockResolvedValue({}),
      },
      student: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 's1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      teacher: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 't1' }),
      },
      subject: { count: jest.fn().mockResolvedValue(1) },
      studentGuardian: { create: jest.fn() },
      accountActivation: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      refreshToken: { updateMany: jest.fn() },
      $transaction: jest.fn((fn) => fn(db)),
    };
    mail = { send: jest.fn().mockResolvedValue(null) };
    service = new ReviewService(
      db as PrismaService,
      mail as RegistrationService,
    );
  });
  it('limits branch admin list queries to the assigned branch and exposes no secret fields', async () => {
    await service.list(admin, 'PENDING');
    expect(db.registrationRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { branchId: 'b1', status: 'PENDING' } }),
    );
    const select = db.registrationRequest.findMany.mock.calls[0][0].select;
    expect(select).not.toHaveProperty('emailVerificationTokenHash');
    expect(select).not.toHaveProperty('cvStorageKey');
  });
  it('allows head office to review all branches', async () => {
    await service.list(superAdmin, 'PENDING');
    expect(db.registrationRequest.findMany.mock.calls[0][0].where).toEqual({
      status: 'PENDING',
    });
  });
  it('rejects a teacher even if service is called directly', async () => {
    await expect(
      service.list({ ...admin, role: UserRole.TEACHER }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('scopes detail and CV and returns not-found across branches', async () => {
    db.registrationRequest.findFirst.mockResolvedValue(null);
    await expect(service.detail(admin, 'outside')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.cv(admin, 'outside')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.registrationRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'outside', branchId: 'b1' } }),
    );
  });
  it('does not provision unverified applicants', async () => {
    db.registrationRequest.findFirst.mockResolvedValue({
      ...applicant,
      status: 'AWAITING_EMAIL_VERIFICATION',
      emailVerifiedAt: null,
    });
    await expect(service.approve(admin, 'r1', cfg)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(db.user.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });
  it('rejects a lost approval race within the transaction and sends no credentials', async () => {
    db.registrationRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.approve(admin, 'r1', cfg)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(mail.send).not.toHaveBeenCalled();
  });
  it('filters applications by role without weakening branch scope', async () => {
    await service.list(admin, 'PENDING', '2', 'STUDENT');
    expect(db.registrationRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { branchId: 'b1', status: 'PENDING', applicantRole: 'STUDENT' },
        skip: 25,
      }),
    );
    await service.list(superAdmin, 'PENDING', '1', 'TEACHER');
    expect(db.registrationRequest.count).toHaveBeenLastCalledWith({
      where: { status: 'PENDING', applicantRole: 'TEACHER' },
    });
    await expect(
      service.list(admin, undefined, '1', 'SUPER_ADMIN'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('satisfies the SQL approval check at the statement that changes status', async () => {
    db.registrationRequest.updateMany.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => {
        if (
          data.status === 'APPROVED' &&
          (!data.approvedUserId || !data.reviewedById || !data.reviewedAt)
        )
          throw new Error('RegistrationRequest_review_state_check');
        return { count: 1 };
      },
    );
    await expect(service.approve(admin, 'r1', cfg)).resolves.toMatchObject({
      status: 'APPROVED',
    });
    expect(db.student.create.mock.invocationCallOrder[0]).toBeLessThan(
      db.registrationRequest.updateMany.mock.invocationCallOrder[0],
    );
  });
  it('creates a student profile, preserves branch numbering, hashes emailed credentials and tracks delivery', async () => {
    const result = await service.approve(admin, 'r1', cfg);
    expect(result).toEqual({
      status: 'APPROVED',
      userId: 'u1',
      emailStatus: 'SENT',
    });
    const data = db.user.create.mock.calls[0][0].data;
    expect(data.role).toBe('STUDENT');
    expect(
      data.accountActivation.create.expiresAt.getTime() - Date.now(),
    ).toBeGreaterThan(86_390_000);
    const secret = mail.send.mock.calls[0][1].text.match(
      /Temporary password: (\S+)/,
    )[1];
    expect(await bcrypt.compare(secret, data.passwordHash)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(db.student.create.mock.calls[0][0].data).toMatchObject({
      userId: 'u1',
      studentCode: 'STU_WAW_0007',
      educationLevel: 'BACHELOR',
    });
    expect(db.registrationRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'r1',
        status: 'PENDING',
        emailVerifiedAt: { not: null },
        approvedUserId: null,
      },
      data: expect.objectContaining({
        status: 'APPROVED',
        approvedUserId: 'u1',
        reviewedById: 'admin',
      }),
    });
  });
  it('copies a minor guardian into linked records', async () => {
    db.registrationRequest.findFirst.mockResolvedValue({
      ...applicant,
      dateOfBirth: new Date('2015-01-01'),
      guardianFirstName: 'Pat',
      guardianLastName: 'Smith',
      guardianPhone: '+48123456789',
      guardianRelationship: 'MOTHER',
    });
    await service.approve(admin, 'r1', cfg);
    expect(db.studentGuardian.create.mock.calls[0][0].data).toMatchObject({
      student: { connect: { id: 's1' } },
      isPrimary: true,
      guardian: { create: { firstName: 'Pat' } },
    });
  });
  it('provisions teacher with plain TEACHER role and approved subjects', async () => {
    db.registrationRequest.findFirst.mockResolvedValue({
      ...applicant,
      applicantRole: 'TEACHER',
      teachingExperience: 'Two years',
      cvStorageKey: 'cv.pdf',
      subjects: [{ subjectId: 'sub1' }],
    });
    await service.approve(admin, 'r1', cfg);
    expect(db.user.create.mock.calls[0][0].data.role).toBe('TEACHER');
    expect(db.teacher.create.mock.calls[0][0].data).toMatchObject({
      userId: 'u1',
      teachingExperience: 'Two years',
      subjects: { create: [{ subjectId: 'sub1' }] },
    });
  });
  it('keeps approval and marks delivery failure for regeneration', async () => {
    mail.send.mockRejectedValue(new Error('mail failed'));
    expect(await service.approve(admin, 'r1', cfg)).toMatchObject({
      status: 'APPROVED',
      emailStatus: 'FAILED',
    });
    expect(
      db.accountActivation.updateMany.mock.calls[0][0].data.emailStatus,
    ).toBe('FAILED');
  });
  it('denies a request without creating any account', async () => {
    expect(
      await service.deny(admin, 'r1', { note: 'Review complete' }, cfg),
    ).toEqual({ status: 'DENIED', emailStatus: 'SENT' });
    expect(db.user.create).not.toHaveBeenCalled();
    expect(
      db.registrationRequest.updateMany.mock.calls[0][0].data,
    ).toMatchObject({
      status: 'DENIED',
      reviewedById: 'admin',
      decisionNote: 'Review complete',
    });
    expect(mail.send.mock.calls[0][1].text).not.toContain('Review complete');
  });
  it('links an existing student instead of creating a duplicate student', async () => {
    db.student.findFirst.mockResolvedValue({
      ...applicant,
      id: 's1',
      userId: null,
    });
    db.registrationRequest.findFirst.mockResolvedValue(null);
    await service.activateStudent(admin, 's1', { email: applicant.email }, cfg);
    expect(db.student.create).not.toHaveBeenCalled();
    expect(db.student.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', userId: null, isDeleted: false },
      data: { userId: 'u1' },
    });
  });
  it('does not activate a student with an account', async () => {
    db.student.findFirst.mockResolvedValue({ ...applicant, userId: 'old' });
    await expect(
      service.activateStudent(admin, 's1', { email: applicant.email }, cfg),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(db.user.create).not.toHaveBeenCalled();
  });
  it('reissues pending credentials, invalidates sessions and updates delivery attempt', async () => {
    db.user.findFirst.mockResolvedValue({
      id: 'u1',
      email: applicant.email,
      role: 'STUDENT',
      branchId: 'b1',
      student: { branchId: 'b1', isDeleted: false },
      accountActivation: {
        mustChangePassword: true,
        emailStatus: 'FAILED',
        emailAttempts: 1,
        updatedAt: new Date(),
        issuedAt: new Date(),
      },
      approvedRegistration: { id: 'r1' },
    });
    await service.reissue(admin, 'u1', cfg);
    expect(db.user.update.mock.calls[0][0].data.tokenVersion).toEqual({
      increment: 1,
    });
    expect(db.refreshToken.updateMany).toHaveBeenCalled();
    expect(
      db.accountActivation.updateMany.mock.calls[1][0].where.emailAttempts,
    ).toBe(2);
  });
  it('does not regenerate an already activated account', async () => {
    db.user.findFirst.mockResolvedValue({
      id: 'u1',
      email: applicant.email,
      role: 'STUDENT',
      branchId: 'b1',
      student: { branchId: 'b1', isDeleted: false },
      accountActivation: { mustChangePassword: false },
    });
    await expect(service.reissue(admin, 'u1', cfg)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(db.user.update).not.toHaveBeenCalled();
  });
});
