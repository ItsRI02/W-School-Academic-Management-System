import { Test, TestingModule } from '@nestjs/testing';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import type { Request, Response } from 'express';

function mockRes(): Partial<Response> {
  return { cookie: jest.fn(), clearCookie: jest.fn() } as any;
}

function mockReq(cookies: Record<string, string> = {}): Partial<Request> {
  return {
    ip: '127.0.0.1',
    get: jest.fn().mockReturnValue('jest-agent'),
    cookies,
  } as any;
}

describe('AuthController', () => {
  let controller: AuthController;
  let authService: any;

  beforeEach(async () => {
    authService = {
      login: jest.fn(),
      refresh: jest.fn(),
      logout: jest.fn().mockResolvedValue(undefined),
      logoutAll: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('login sets the refresh cookie and never returns the raw refresh token in the body', async () => {
    authService.login.mockResolvedValue({
      accessToken: 'at',
      refreshToken: 'rt-raw',
      user: { id: 'u1' },
    });
    const res = mockRes();

    const body = await controller.login(
      { email: 'a@x.com', password: 'pw' },
      mockReq() as Request,
      res as Response,
    );

    expect(res.cookie).toHaveBeenCalledWith(
      'rt',
      'rt-raw',
      expect.objectContaining({ httpOnly: true, path: '/auth' }),
    );
    expect(body).toEqual({ accessToken: 'at', user: { id: 'u1' } });
    expect((body as any).refreshToken).toBeUndefined();
  });

  it('refresh reads the rt cookie and rotates it', async () => {
    authService.refresh.mockResolvedValue({
      accessToken: 'at2',
      refreshToken: 'rt-new',
      user: { id: 'u1' },
    });
    const res = mockRes();

    await controller.refresh(
      mockReq({ rt: 'rt-old' }) as Request,
      res as Response,
    );

    expect(authService.refresh).toHaveBeenCalledWith(
      'rt-old',
      expect.any(Object),
    );
    expect(res.cookie).toHaveBeenCalledWith('rt', 'rt-new', expect.any(Object));
  });

  it('refresh clears the cookie and rethrows when the service rejects', async () => {
    authService.refresh.mockRejectedValue(new Error('invalid'));
    const res = mockRes();

    await expect(
      controller.refresh(mockReq({ rt: 'bad' }) as Request, res as Response),
    ).rejects.toThrow('invalid');
    expect(res.clearCookie).toHaveBeenCalledWith('rt', { path: '/auth' });
  });

  it('logout always clears the cookie, even with no cookie present', async () => {
    const res = mockRes();

    const body = await controller.logout(mockReq() as Request, res as Response);

    expect(authService.logout).toHaveBeenCalledWith(undefined);
    expect(res.clearCookie).toHaveBeenCalledWith('rt', { path: '/auth' });
    expect(body).toEqual({ success: true });
  });

  it('logoutAll delegates to the service with the authenticated user id and clears the cookie', async () => {
    const res = mockRes();

    const body = await controller.logoutAll(
      { userId: 'u1' } as any,
      res as Response,
    );

    expect(authService.logoutAll).toHaveBeenCalledWith('u1');
    expect(res.clearCookie).toHaveBeenCalled();
    expect(body).toEqual({ success: true });
  });

  it('me returns the CurrentUser payload as-is', () => {
    const user = {
      userId: 'u1',
      email: 'a@x.com',
      role: 'ADMIN',
      branchId: 'b1',
    };
    expect(controller.me(user as any)).toBe(user);
  });
});
