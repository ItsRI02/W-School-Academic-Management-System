import { Test, TestingModule } from '@nestjs/testing';
import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';

import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

describe('UsersService', () => {
  let service: UsersService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      branch: { findFirst: jest.fn() },
      refreshToken: { updateMany: jest.fn() },
      $transaction: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [UsersService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('findByEmail normalizes casing/whitespace and excludes soft-deleted users', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await service.findByEmail('  Admin@X.com  ');

    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: 'admin@x.com', isDeleted: false },
      }),
    );
  });

  it('findById throws NotFoundException for a missing or soft-deleted user', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(service.findById('u1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('findAuthUserById selects only the fields JwtStrategy needs', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1' });

    await service.findAuthUserById('u1');

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: {
        id: true,
        email: true,
        role: true,
        branchId: true,
        isActive: true,
        isDeleted: true,
        tokenVersion: true,
        student: { select: { branchId: true, isDeleted: true } },
        teacher: {
          select: { branchId: true, isDeleted: true, isActive: true },
        },
        branch: { select: { isActive: true, isDeleted: true } },
        accountActivation: {
          select: { mustChangePassword: true, expiresAt: true },
        },
      },
    });
  });

  describe('createAdmin', () => {
    const dto = {
      firstName: 'New',
      lastName: 'Admin',
      email: 'new.admin@x.com',
      password: 'Str0ngPass!',
      branchId: 'b1',
    };

    it('creates an ADMIN in the given branch with a hashed password', async () => {
      prisma.branch.findFirst.mockResolvedValue({
        id: 'b1',
        isActive: true,
        isDeleted: false,
      });
      prisma.user.create.mockResolvedValue({
        id: 'u1',
        firstName: 'New',
        lastName: 'Admin',
        email: 'new.admin@x.com',
        role: UserRole.ADMIN,
        branchId: 'b1',
        isActive: true,
        isDeleted: false,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        passwordHash: 'hashed',
      });

      const result = await service.createAdmin(dto);

      const createCall = prisma.user.create.mock.calls[0][0];
      expect(createCall.data.role).toBe(UserRole.ADMIN);
      expect(createCall.data.branchId).toBe('b1');
      expect(createCall.data.passwordHash).not.toBe(dto.password);
      expect(
        await bcrypt.compare(dto.password, createCall.data.passwordHash),
      ).toBe(true);
      // Never leaks the hash back to the caller.
      expect((result as any).passwordHash).toBeUndefined();
    });

    it('rejects when the target branch is missing/inactive', async () => {
      prisma.branch.findFirst.mockResolvedValue(null);

      await expect(service.createAdmin(dto)).rejects.toThrow();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    // Duplicate-email -> 409 goes through the shared rethrowAsConflict()
    // utility (already used identically by Rooms/Subjects/Branches) and is
    // covered end-to-end against a real unique-constraint violation by the
    // users.e2e-spec.ts "rejects a duplicate email with 409" test instead of
    // being re-mocked here.
  });

  describe('findAllAdmins / findAdminById', () => {
    it('only ever queries role=ADMIN', async () => {
      prisma.user.findMany.mockResolvedValue([]);
      prisma.user.count.mockResolvedValue(0);

      await service.findAllAdmins({ page: 1, limit: 20 } as any);

      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ role: UserRole.ADMIN }),
        }),
      );
    });

    it('findAdminById 404s for a SUPER_ADMIN id (never targetable here)', async () => {
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(service.findAdminById('sa1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { id: 'sa1', role: UserRole.ADMIN, isDeleted: false },
      });
    });
  });

  describe('softDeleteAdmin', () => {
    const caller: AuthUser = {
      userId: 'sa1',
      email: 'sa@x.com',
      role: UserRole.SUPER_ADMIN,
      branchId: null,
    };

    it('soft-deletes the target and invalidates their sessions', async () => {
      prisma.user.findFirst.mockResolvedValue({
        id: 'u1',
        role: UserRole.ADMIN,
      });
      prisma.user.update.mockResolvedValue({
        id: 'u1',
        firstName: 'A',
        lastName: 'B',
        email: 'a@x.com',
        role: UserRole.ADMIN,
        branchId: 'b1',
        isActive: false,
        isDeleted: true,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.softDeleteAdmin('u1', caller);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { isDeleted: true, isActive: false },
      });
      expect(prisma.$transaction).toHaveBeenCalled();
      expect(result.isDeleted).toBe(true);
    });

    it('refuses to let a SUPER_ADMIN delete their own account', async () => {
      prisma.user.findFirst.mockResolvedValue({
        id: 'sa1',
        role: UserRole.ADMIN,
      });

      await expect(
        service.softDeleteAdmin('sa1', caller),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('resetAdminPassword', () => {
    it('hashes the new password and invalidates existing sessions', async () => {
      prisma.user.findFirst.mockResolvedValue({
        id: 'u1',
        role: UserRole.ADMIN,
      });
      prisma.user.update.mockResolvedValue({});

      await service.resetAdminPassword('u1', { newPassword: 'NewPass123!' });

      const updateCall = prisma.user.update.mock.calls[0][0];
      expect(
        await bcrypt.compare('NewPass123!', updateCall.data.passwordHash),
      ).toBe(true);
      expect(prisma.$transaction).toHaveBeenCalled();
    });
  });

  describe('changeOwnPassword', () => {
    const currentHash = bcrypt.hashSync('CorrectPass123!', 4);

    it('rejects an incorrect current password', async () => {
      prisma.user.findFirst.mockResolvedValue({
        id: 'u1',
        passwordHash: currentHash,
        isDeleted: false,
      });

      await expect(
        service.changeOwnPassword('u1', {
          currentPassword: 'WrongPassword!',
          newPassword: 'NewPass123!',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('rejects a new password longer than bcrypt’s 72-byte limit', async () => {
      prisma.user.findFirst.mockResolvedValue({
        id: 'u1',
        passwordHash: currentHash,
        isDeleted: false,
      });
      await expect(
        service.changeOwnPassword('u1', {
          currentPassword: 'CorrectPass123!',
          newPassword: 'ą'.repeat(37),
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('changes the password and invalidates all sessions on success', async () => {
      prisma.user.findFirst.mockResolvedValue({
        id: 'u1',
        passwordHash: currentHash,
        isDeleted: false,
      });
      prisma.user.update.mockResolvedValue({});

      const result = await service.changeOwnPassword('u1', {
        currentPassword: 'CorrectPass123!',
        newPassword: 'NewPass123!',
      });

      const updateCall = prisma.user.update.mock.calls[0][0];
      expect(
        await bcrypt.compare('NewPass123!', updateCall.data.passwordHash),
      ).toBe(true);
      expect(prisma.$transaction).toHaveBeenCalled();
      expect(result).toEqual({ success: true });
    });
  });

  describe('updateOwnProfile', () => {
    it('updates only the caller record, never touching password/role/branch', async () => {
      prisma.user.update.mockResolvedValue({
        id: 'u1',
        firstName: 'New',
        lastName: 'Name',
        email: 'a@x.com',
        role: UserRole.ADMIN,
        branchId: 'b1',
        isActive: true,
        isDeleted: false,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await service.updateOwnProfile('u1', {
        firstName: 'New',
        lastName: 'Name',
      });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { firstName: 'New', lastName: 'Name' },
      });
    });
  });
});
