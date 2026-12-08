import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { UserRole } from '../../generated/prisma/client';
const secret = 'Ws!TemporaryPassword9';
const hash = bcrypt.hashSync(secret, 4);
const makeUser = () => ({
  id: 'u1',
  firstName: 'A',
  lastName: 'B',
  email: 'student@example.com',
  passwordHash: hash,
  role: UserRole.STUDENT,
  tokenVersion: 0,
  isDeleted: false,
  isActive: true,
  branchId: 'b1',
  branch: { id: 'b1', name: 'Warsaw', isActive: true, isDeleted: false },
  student: { branchId: 'b1', isDeleted: false },
  accountActivation: {
    mustChangePassword: true,
    expiresAt: new Date(Date.now() + 60_000),
  },
});
const claims = {
  sub: 'u1',
  role: UserRole.STUDENT,
  tv: 0,
  iat: 0,
  exp: 9999999999,
};
describe('V3 temporary credentials authentication', () => {
  let db: any, user: any, users: any, auth: AuthService;
  beforeEach(() => {
    user = makeUser();
    db = {
      user: {
        findFirst: jest.fn().mockImplementation(() => Promise.resolve(user)),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      accountActivation: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      refreshToken: {
        create: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn(),
      },
      $transaction: jest.fn((fn) => fn(db)),
    };
    users = {
      findByEmail: jest.fn().mockImplementation(() => Promise.resolve(user)),
      updateLastLogin: jest.fn().mockResolvedValue(null),
      findAuthUserById: jest
        .fn()
        .mockImplementation(() => Promise.resolve(user)),
    };
    auth = new AuthService(db, users, {
      signAsync: jest.fn().mockResolvedValue('access'),
    } as any);
  });
  it('returns mandatory change flag for valid temporary credentials', async () => {
    const r = await auth.login({ email: user.email, password: secret }, {});
    expect(r.user).toMatchObject({ role: 'STUDENT', mustChangePassword: true });
    expect(db.refreshToken.create).toHaveBeenCalled();
  });
  it('rejects expired temporary credentials at login', async () => {
    user.accountActivation.expiresAt = new Date(0);
    await expect(
      auth.login({ email: user.email, password: secret }, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.refreshToken.create).not.toHaveBeenCalled();
  });
  it('refuses expired temporary credentials at refresh', async () => {
    user.accountActivation.expiresAt = new Date(0);
    db.refreshToken.findUnique.mockResolvedValue({
      id: 'r',
      familyId: 'f',
      expiresAt: new Date(Date.now() + 60_000),
      user,
    });
    await expect(auth.refresh('refresh', {})).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(db.refreshToken.create).not.toHaveBeenCalled();
  });
  it('rejects a soft-deleted student even with otherwise valid credentials', async () => {
    user.student.isDeleted = true;
    await expect(
      auth.login({ email: user.email, password: secret }, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('resolves temporary flag from the database, and denies expired sessions and deleted students', async () => {
    const strategy = new JwtStrategy(
      new ConfigService({ JWT_SECRET: 'test-only-secret' }),
      users,
    );
    expect(await strategy.validate(claims)).toMatchObject({
      mustChangePassword: true,
    });
    user.accountActivation.expiresAt = new Date(0);
    await expect(strategy.validate(claims)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    user.accountActivation.expiresAt = new Date(Date.now() + 60_000);
    user.student.isDeleted = true;
    await expect(strategy.validate(claims)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
  it('changes the password, clears the activation flag, and revokes sessions in the same transaction', async () => {
    const svc = new UsersService(db);
    expect(
      await svc.changeOwnPassword('u1', {
        currentPassword: secret,
        newPassword: 'MyNewPassword2026!',
      }),
    ).toEqual({ success: true });
    const write = db.user.updateMany.mock.calls[0][0];
    expect(
      await bcrypt.compare('MyNewPassword2026!', write.data.passwordHash),
    ).toBe(true);
    expect(write.where.passwordHash).toBe(hash);
    expect(write.data.tokenVersion).toEqual({ increment: 1 });
    expect(
      db.accountActivation.updateMany.mock.calls[0][0].data.mustChangePassword,
    ).toBe(false);
    expect(db.refreshToken.updateMany).toHaveBeenCalled();
  });
  it('rejects reuse of the temporary password and expired activation', async () => {
    const svc = new UsersService(db);
    await expect(
      svc.changeOwnPassword('u1', {
        currentPassword: secret,
        newPassword: secret,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    user.accountActivation.expiresAt = new Date(0);
    await expect(
      svc.changeOwnPassword('u1', {
        currentPassword: secret,
        newPassword: 'MyNewPassword2026!',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });
  it('does not let a stale login issue a refresh token after credentials change', async () => {
    db.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      auth.login({ email: user.email, password: secret }, {}),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.refreshToken.create).not.toHaveBeenCalled();
  });
  it('blocks legacy teacher credential editing while activation is pending', async () => {
    db.accountActivation.findUnique = jest
      .fn()
      .mockResolvedValue({ mustChangePassword: true });
    await expect(
      new UsersService(db).updateTeacherUser(db, 'u1', {
        email: 'changed@example.com',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
