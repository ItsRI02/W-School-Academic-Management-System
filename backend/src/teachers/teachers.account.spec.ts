import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';

import { TeachersService } from './teachers.service';
import { UsersService } from '../users/users.service';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const superAdmin: AuthUser = {
  userId: 'sa',
  email: 'sa@x.com',
  role: UserRole.SUPER_ADMIN,
  branchId: null,
};

const teacher = (overrides: object = {}) => ({
  id: 't1',
  branchId: 'b1',
  firstName: 'Sara',
  lastName: 'Benali',
  userId: null,
  rankId: null,
  score: null,
  isActive: true,
  isDeleted: false,
  ...overrides,
});

describe('TeachersService — account, rank, score', () => {
  let service: TeachersService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      teacher: {
        findFirst: jest.fn().mockResolvedValue(teacher()),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          ...teacher(),
          rank: null,
          user: null,
        }),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      teacherRank: { findUnique: jest.fn() },
      accountActivation: { findUnique: jest.fn().mockResolvedValue(null) },
      user: {
        create: jest.fn().mockResolvedValue({ id: 'u-new' }),
        update: jest.fn(),
      },
      refreshToken: { updateMany: jest.fn() },
      $transaction: jest.fn((fn: any) => fn(prisma)),
    };
    // The real UsersService over the same mock: credentials are its job, and these
    // tests assert what actually reaches the User table.
    service = new TeachersService(prisma, new UsersService(prisma));
  });

  it('creates the account in the existing User table, with a bcrypt hash and never the plain password', async () => {
    await service.updateAccount(
      't1',
      { email: '  Sara@Daradjat.com ', password: 'Str0ngPass!' },
      superAdmin,
    );

    const { data } = prisma.user.create.mock.calls[0][0];
    expect(data).toEqual(
      expect.objectContaining({
        firstName: 'Sara',
        lastName: 'Benali',
        email: 'sara@daradjat.com',
        role: UserRole.TEACHER,
        branchId: 'b1',
      }),
    );
    expect(data.password).toBeUndefined();
    expect(data.passwordHash).not.toBe('Str0ngPass!');
    expect(await bcrypt.compare('Str0ngPass!', data.passwordHash)).toBe(true);

    expect(prisma.teacher.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { userId: 'u-new', rankId: undefined, score: undefined },
    });
  });

  it('links the new account only while the teacher still has none, so a concurrent create cannot leave a second User', async () => {
    await service.updateAccount(
      't1',
      { email: 'sara@daradjat.com', password: 'Str0ngPass!' },
      superAdmin,
    );
    expect(prisma.teacher.updateMany).toHaveBeenCalledWith({
      where: { id: 't1', userId: null },
      data: { userId: 'u-new' },
    });

    // Another request linked an account between this one's read and its write.
    prisma.teacher.updateMany.mockResolvedValue({ count: 0 });
    prisma.teacher.update.mockClear();
    await expect(
      service.updateAccount(
        't1',
        { email: 'second@daradjat.com', password: 'Str0ngPass!' },
        superAdmin,
      ),
    ).rejects.toThrow(ConflictException);
    expect(prisma.teacher.update).not.toHaveBeenCalled();
  });

  it('reports a taken email as a 409 when creating the account', async () => {
    prisma.user.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    await expect(
      service.updateAccount(
        't1',
        { email: 'taken@x.com', password: 'Str0ngPass!' },
        superAdmin,
      ),
    ).rejects.toThrow(ConflictException);
    expect(prisma.teacher.update).not.toHaveBeenCalled();
  });

  describe('createAccount (POST) — create only', () => {
    it('creates and links the account of a teacher who has none', async () => {
      await service.createAccount(
        't1',
        { email: 'sara@daradjat.com', password: 'Str0ngPass!', score: 60 },
        superAdmin,
      );

      expect(prisma.user.create).toHaveBeenCalledTimes(1);
      expect(prisma.teacher.update).toHaveBeenCalledWith({
        where: { id: 't1' },
        data: { userId: 'u-new', rankId: undefined, score: 60 },
      });
    });

    it('refuses a teacher who already has an account, and changes nothing', async () => {
      prisma.teacher.findFirst.mockResolvedValue(teacher({ userId: 'u1' }));

      await expect(
        service.createAccount(
          't1',
          { email: 'other@daradjat.com', password: 'Str0ngPass!' },
          superAdmin,
        ),
      ).rejects.toThrow(ConflictException);

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.teacher.update).not.toHaveBeenCalled();
    });
  });

  it('needs both email and password to create an account', async () => {
    for (const dto of [
      { email: 'a@x.com' },
      { password: 'Str0ngPass!' },
      { role: UserRole.PEDAGOGIES },
    ]) {
      await expect(
        service.updateAccount('t1', dto, superAdmin),
      ).rejects.toThrow(BadRequestException);
    }
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('changes rank and score without requiring or touching an account', async () => {
    prisma.teacherRank.findUnique.mockResolvedValue({
      id: 'r1',
      isActive: true,
    });

    await service.updateAccount('t1', { rankId: 'r1', score: 92 }, superAdmin);

    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.teacher.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { userId: null, rankId: 'r1', score: 92 },
    });
  });

  it('clears rank and score with null', async () => {
    await service.updateAccount(
      't1',
      { rankId: null, score: null },
      superAdmin,
    );

    expect(prisma.teacherRank.findUnique).not.toHaveBeenCalled();
    expect(prisma.teacher.update.mock.calls[0][0].data).toEqual({
      userId: null,
      rankId: null,
      score: null,
    });
  });

  it('refuses an unknown or inactive rank', async () => {
    prisma.teacherRank.findUnique.mockResolvedValue(null);
    await expect(
      service.updateAccount('t1', { rankId: 'nope' }, superAdmin),
    ).rejects.toThrow(BadRequestException);

    prisma.teacherRank.findUnique.mockResolvedValue({
      id: 'r1',
      isActive: false,
    });
    await expect(
      service.updateAccount('t1', { rankId: 'r1' }, superAdmin),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.teacher.update).not.toHaveBeenCalled();
  });

  describe('existing account', () => {
    beforeEach(() => {
      prisma.teacher.findFirst.mockResolvedValue(teacher({ userId: 'u1' }));
    });

    it('rejects legacy password resets while temporary credentials remain active', async () => {
      prisma.accountActivation.findUnique.mockResolvedValue({
        mustChangePassword: true,
      });
      await expect(
        service.updateAccount('t1', { password: 'NewPass123!' }, superAdmin),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('updates the role in place without ending sessions', async () => {
      await service.updateAccount(
        't1',
        { role: UserRole.CODING_MANAGER },
        superAdmin,
      );

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: {
          email: undefined,
          role: UserRole.CODING_MANAGER,
          passwordHash: undefined,
        },
      });
      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('edits the existing User row and never creates or re-links an account', async () => {
      await service.updateAccount(
        't1',
        {
          email: 'New@Daradjat.com',
          password: 'NewPass123!',
          role: UserRole.PEDAGOGIES,
        },
        superAdmin,
      );

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.teacher.updateMany).not.toHaveBeenCalled();
      expect(prisma.user.update).toHaveBeenCalledTimes(1);
      expect(prisma.user.update.mock.calls[0][0]).toMatchObject({
        where: { id: 'u1' },
        data: { email: 'new@daradjat.com', role: UserRole.PEDAGOGIES },
      });
      expect(prisma.teacher.update.mock.calls[0][0].data.userId).toBe('u1');
    });

    it('hashes a new password and signs the teacher out everywhere', async () => {
      await service.updateAccount(
        't1',
        { password: 'NewPass123!' },
        superAdmin,
      );

      const { data } = prisma.user.update.mock.calls[0][0];
      expect(await bcrypt.compare('NewPass123!', data.passwordHash)).toBe(true);
      expect(data.tokenVersion).toEqual({ increment: 1 });
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('reports a taken email as a 409', async () => {
      prisma.user.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(
        service.updateAccount('t1', { email: 'taken@x.com' }, superAdmin),
      ).rejects.toThrow(ConflictException);
    });
  });

  it('never selects or returns password material', async () => {
    prisma.teacher.findUniqueOrThrow.mockResolvedValue({
      ...teacher({ userId: 'u1', score: 92 }),
      rank: { id: 'r1', name: 'Rank' },
      user: { email: 'sara@x.com', role: UserRole.TEACHER, lastLoginAt: null },
    });

    const result = await service.getAccount('t1', superAdmin);

    expect(
      prisma.teacher.findUniqueOrThrow.mock.calls[0][0].include.user,
    ).toEqual({ select: { email: true, role: true, lastLoginAt: true } });
    expect(result).toEqual({
      teacherId: 't1',
      firstName: 'Sara',
      lastName: 'Benali',
      branchId: 'b1',
      hasAccount: true,
      email: 'sara@x.com',
      role: UserRole.TEACHER,
      lastLoginAt: null,
      rank: { id: 'r1', name: 'Rank' },
      score: 92,
      scoreRange: { min: 0, max: 100 },
    });
  });

  describe('score range (TEACHER_SCORE_MIN / TEACHER_SCORE_MAX)', () => {
    afterEach(() => {
      delete process.env.TEACHER_SCORE_MIN;
      delete process.env.TEACHER_SCORE_MAX;
    });

    it('is 0–100 by default', async () => {
      for (const score of [-1, 101]) {
        await expect(
          service.updateAccount('t1', { score }, superAdmin),
        ).rejects.toThrow(BadRequestException);
      }
      expect(prisma.teacher.update).not.toHaveBeenCalled();

      await service.updateAccount('t1', { score: 0 }, superAdmin);
      await service.updateAccount('t1', { score: 100 }, superAdmin);
      expect(prisma.teacher.update).toHaveBeenCalledTimes(2);
    });

    it('follows the configured range, and reports it', async () => {
      process.env.TEACHER_SCORE_MIN = '1';
      process.env.TEACHER_SCORE_MAX = '20';

      await expect(
        service.updateAccount('t1', { score: 92 }, superAdmin),
      ).rejects.toThrow('score must be between 1 and 20');

      const result = await service.updateAccount(
        't1',
        { score: 18 },
        superAdmin,
      );
      expect(result.scoreRange).toEqual({ min: 1, max: 20 });
    });
  });

  it('soft-deleting a teacher retires their login account and ends its sessions', async () => {
    prisma.teacher.findFirst.mockResolvedValue(teacher({ userId: 'u1' }));
    prisma.$transaction = jest.fn((ops: any) => Promise.all(ops));

    await service.softDelete('t1', superAdmin);

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { isDeleted: true, isActive: false },
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { tokenVersion: { increment: 1 } },
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('soft-deleting a teacher without an account touches no user', async () => {
    await service.softDelete('t1', superAdmin);

    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
