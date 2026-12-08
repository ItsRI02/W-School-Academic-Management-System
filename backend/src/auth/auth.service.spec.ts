import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';

import { AuthService } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { UserRole } from '../../generated/prisma/client';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: any;
  let usersService: any;
  let jwtService: any;

  const meta = { ip: '127.0.0.1', userAgent: 'jest' };

  const branch = { id: 'branch-1', isActive: true, isDeleted: false };
  const passwordHash = bcrypt.hashSync('CorrectPass123!', 4);
  const activeAdmin = {
    id: 'user-1',
    email: 'admin@x.com',
    passwordHash,
    role: UserRole.ADMIN,
    branchId: 'branch-1',
    branch,
    isActive: true,
    isDeleted: false,
    tokenVersion: 0,
    firstName: 'A',
    lastName: 'B',
  };

  beforeEach(async () => {
    prisma = {
      refreshToken: {
        create: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
      user: { update: jest.fn() },
      $transaction: jest.fn(),
    };
    usersService = {
      findByEmail: jest.fn(),
      updateLastLogin: jest.fn().mockResolvedValue(undefined),
    };
    jwtService = { signAsync: jest.fn().mockResolvedValue('signed.jwt.token') };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('login', () => {
    it('returns an access token and public user profile for valid credentials', async () => {
      usersService.findByEmail.mockResolvedValue(activeAdmin);

      const result = await service.login(
        { email: 'admin@x.com', password: 'CorrectPass123!' },
        meta,
      );

      expect(result.accessToken).toBe('signed.jwt.token');
      expect(result.user).toEqual(
        expect.objectContaining({
          id: 'user-1',
          email: 'admin@x.com',
          role: UserRole.ADMIN,
        }),
      );
      expect(result.refreshToken).toEqual(expect.any(String));
    });

    it('signs the access token with the issuer/audience/tokenVersion claims', async () => {
      usersService.findByEmail.mockResolvedValue(activeAdmin);

      await service.login(
        { email: 'admin@x.com', password: 'CorrectPass123!' },
        meta,
      );

      expect(jwtService.signAsync).toHaveBeenCalledWith(
        { sub: 'user-1', role: UserRole.ADMIN, tv: 0 },
        expect.objectContaining({
          issuer: 'academy-api',
          audience: 'academy-admin',
          expiresIn: '15m',
        }),
      );
    });

    it('rejects a wrong password', async () => {
      usersService.findByEmail.mockResolvedValue(activeAdmin);

      await expect(
        service.login(
          { email: 'admin@x.com', password: 'WrongPassword!' },
          meta,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects an unknown email but still runs a bcrypt compare (constant-time)', async () => {
      usersService.findByEmail.mockResolvedValue(null);
      const compareSpy = jest.spyOn(bcrypt, 'compare');

      await expect(
        service.login({ email: 'nobody@x.com', password: 'anything123' }, meta),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(compareSpy).toHaveBeenCalled();
    });

    it('rejects a soft-deleted user', async () => {
      usersService.findByEmail.mockResolvedValue({
        ...activeAdmin,
        isDeleted: true,
      });

      await expect(
        service.login(
          { email: 'admin@x.com', password: 'CorrectPass123!' },
          meta,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects an inactive user', async () => {
      usersService.findByEmail.mockResolvedValue({
        ...activeAdmin,
        isActive: false,
      });

      await expect(
        service.login(
          { email: 'admin@x.com', password: 'CorrectPass123!' },
          meta,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects an ADMIN whose branch is inactive with a distinct 403 (not the generic 401)', async () => {
      usersService.findByEmail.mockResolvedValue({
        ...activeAdmin,
        branch: { ...branch, isActive: false },
      });

      await expect(
        service.login(
          { email: 'admin@x.com', password: 'CorrectPass123!' },
          meta,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects an ADMIN whose branch is soft-deleted with a distinct 403 (not the generic 401)', async () => {
      usersService.findByEmail.mockResolvedValue({
        ...activeAdmin,
        branch: { ...branch, isDeleted: true },
      });

      await expect(
        service.login(
          { email: 'admin@x.com', password: 'CorrectPass123!' },
          meta,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('allows a SUPER_ADMIN with no branch at all', async () => {
      usersService.findByEmail.mockResolvedValue({
        ...activeAdmin,
        role: UserRole.SUPER_ADMIN,
        branchId: null,
        branch: null,
      });

      const result = await service.login(
        { email: 'admin@x.com', password: 'CorrectPass123!' },
        meta,
      );
      expect(result.user.branch).toBeNull();
    });

    it('persists a new refresh token with a fresh familyId on every login', async () => {
      usersService.findByEmail.mockResolvedValue(activeAdmin);

      await service.login(
        { email: 'admin@x.com', password: 'CorrectPass123!' },
        meta,
      );
      const firstFamily =
        prisma.refreshToken.create.mock.calls[0][0].data.familyId;

      await service.login(
        { email: 'admin@x.com', password: 'CorrectPass123!' },
        meta,
      );
      const secondFamily =
        prisma.refreshToken.create.mock.calls[1][0].data.familyId;

      expect(firstFamily).not.toBe(secondFamily);
    });
  });

  describe('refresh — rotation', () => {
    const storedToken = {
      id: 'rt-1',
      familyId: 'family-1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 1000 * 60 * 60),
      user: activeAdmin,
    };

    it('rejects when no token is presented', async () => {
      await expect(service.refresh(undefined, meta)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('rejects an unknown token', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(null);
      await expect(service.refresh('raw-token', meta)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('rejects an expired token', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        ...storedToken,
        expiresAt: new Date(Date.now() - 1000),
      });
      await expect(service.refresh('raw-token', meta)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('rotates successfully: old token claimed, new token issued', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(storedToken);
      prisma.$transaction.mockImplementation(async (fn: any) =>
        fn({
          refreshToken: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            create: jest.fn().mockResolvedValue(undefined),
          },
        }),
      );

      const result = await service.refresh('raw-token', meta);

      expect(result.accessToken).toBe('signed.jwt.token');
      expect(result.refreshToken).toEqual(expect.any(String));
    });

    it('replay/theft detection: a token already revoked (claimed=0) revokes the whole family', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(storedToken);
      prisma.$transaction.mockImplementation(async (fn: any) =>
        fn({
          refreshToken: {
            updateMany: jest.fn().mockResolvedValue({ count: 0 }),
            create: jest.fn(),
          },
        }),
      );

      await expect(service.refresh('raw-token', meta)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { familyId: 'family-1', revokedAt: null },
        }),
      );
    });

    it('rejects refresh after an administrator branch is disabled', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        ...storedToken,
        user: { ...activeAdmin, branch: { ...branch, isActive: false } },
      });
      await expect(service.refresh('raw-token', meta)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { familyId: 'family-1', revokedAt: null },
        }),
      );
    });

    it('rejects refresh for a deactivated legacy teacher', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        ...storedToken,
        user: {
          ...activeAdmin,
          role: UserRole.TEACHER,
          teacher: {
            branchId: activeAdmin.branchId,
            isActive: false,
            isDeleted: false,
          },
        },
      });
      await expect(service.refresh('raw-token', meta)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.refreshToken.updateMany).toHaveBeenCalled();
    });

    it('replay of an already-revoked stored token revokes the family before rejecting', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        ...storedToken,
        revokedAt: new Date(),
      });

      await expect(service.refresh('raw-token', meta)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { familyId: 'family-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('rejects and revokes the family when the owning user is soft-deleted', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        ...storedToken,
        user: { ...activeAdmin, isDeleted: true },
      });

      await expect(service.refresh('raw-token', meta)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { familyId: 'family-1', revokedAt: null },
        }),
      );
    });
  });

  describe('logout', () => {
    it('does nothing when no token is presented', async () => {
      await service.logout(undefined);
      expect(prisma.refreshToken.findUnique).not.toHaveBeenCalled();
    });

    it('revokes the family for a valid token', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        familyId: 'family-1',
      });

      await service.logout('raw-token');

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { familyId: 'family-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('is a no-op for an unknown token (never throws)', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(null);
      await expect(service.logout('unknown-token')).resolves.toBeUndefined();
    });
  });

  describe('logoutAll', () => {
    it('increments tokenVersion and revokes every live refresh token in one atomic transaction', async () => {
      prisma.$transaction.mockResolvedValue(undefined);

      await service.logoutAll('user-1');

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { tokenVersion: { increment: 1 } },
      });
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      // both writes go through $transaction([...]) so they commit/rollback together
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Array));
      expect(prisma.$transaction.mock.calls[0][0]).toHaveLength(2);
    });
  });
});
