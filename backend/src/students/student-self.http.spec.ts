import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { RolesGuard } from '../auth/guards/roles.guard';
import { StudentsModule } from './students.module';
import { StudentsService } from './students.service';
import { StudentSelfService } from './student-self.service';
import { UserRole } from '../../generated/prisma/client';

describe('Student self-service HTTP routing (mock authenticated identity)', () => {
  let app: INestApplication;
  const service = Object.fromEntries(
    [
      'profile',
      'dashboard',
      'courses',
      'groups',
      'teachers',
      'schedule',
      'attendance',
      'card',
    ].map((method) => [method, jest.fn().mockResolvedValue({ method })]),
  );
  const staff = {
    findById: jest.fn().mockResolvedValue({ id: 'staff-student' }),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [StudentsModule],
      providers: [
        // Test-only authentication substitute. Production still uses JwtAuthGuard.
        {
          provide: APP_GUARD,
          useValue: {
            canActivate(ctx: any) {
              const req = ctx.switchToHttp().getRequest();
              const role = req.headers['x-test-role'];
              if (!role) throw new UnauthorizedException();
              req.user = {
                userId: 'own-user',
                branchId: 'own-branch',
                role,
                email: 'test@example.test',
                mustChangePassword: req.headers['x-test-temporary'] === 'yes',
              };
              return true;
            },
          },
        },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    })
      .overrideProvider(StudentsService)
      .useValue(staff)
      .overrideProvider(StudentSelfService)
      .useValue(service)
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    if (app) await app.close();
  });
  it.each([
    ['', 'profile'],
    ['/dashboard', 'dashboard'],
    ['/courses', 'courses'],
    ['/groups', 'groups'],
    ['/teachers', 'teachers'],
    ['/schedule', 'schedule'],
    ['/attendance', 'attendance'],
    ['/card', 'card'],
  ])(
    'routes %s to the self-service controller, ignoring an injected studentId',
    async (path, method) => {
      await request(app.getHttpServer())
        .get('/students/me' + path + '?studentId=someone-else')
        .set('x-test-role', UserRole.STUDENT)
        .expect(200)
        .expect('Cache-Control', 'no-store')
        .expect({ method });
      expect(service[method]).toHaveBeenLastCalledWith(
        expect.objectContaining({
          userId: 'own-user',
          branchId: 'own-branch',
          role: 'STUDENT',
        }),
      );
      expect(staff.findById).not.toHaveBeenCalled();
    },
  );
  it('rejects unauthenticated, staff, and temporary-password requests', async () => {
    await request(app.getHttpServer())
      .get('/students/me/dashboard')
      .expect(401);
    await request(app.getHttpServer())
      .get('/students/me/dashboard')
      .set('x-test-role', UserRole.ADMIN)
      .expect(403);
    await request(app.getHttpServer())
      .get('/students/me/dashboard')
      .set('x-test-role', UserRole.STUDENT)
      .set('x-test-temporary', 'yes')
      .expect(403);
  });
  it('keeps staff ID lookup working while denying it to students', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    await request(app.getHttpServer())
      .get('/students/' + id)
      .set('x-test-role', UserRole.ADMIN)
      .expect(200);
    expect(staff.findById).toHaveBeenLastCalledWith(
      id,
      UserRole.ADMIN,
      'own-branch',
    );
    await request(app.getHttpServer())
      .get('/students/' + id)
      .set('x-test-role', UserRole.STUDENT)
      .expect(403);
  });
});
