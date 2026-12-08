import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { UsersService } from '../users/users.service';
import { StudentSelfController } from '../students/student-self.controller';
import { StudentSelfService } from '../students/student-self.service';
import { TeacherSelfController } from '../teachers/teacher-self.controller';
import { TeacherSelfService } from '../teachers/teacher-self.service';
import { ObservationsService } from '../observations/observations.service';
import { RecordsPdfService } from '../pdf/records-pdf.service';
import { ReviewController } from '../registration/review.controller';
import { ReviewService } from '../registration/review.service';
import { ManagementController } from '../registration/management.controller';
import { ManagementService } from '../registration/management.service';

// Real signed JWTs, real Passport and authorization guards, real route metadata.
// Database reads and domain service methods are mocked, not a live PostgreSQL test.
describe('V3 security HTTP integration', () => {
  let app: INestApplication;
  const secret = 'phase-six-test-only-secret';
  const jwt = new JwtService({ secret });
  const users = { findAuthUserById: jest.fn() };
  const student = { dashboard: jest.fn().mockResolvedValue({ own: true }) };
  const teacher = { getDashboard: jest.fn().mockResolvedValue({ own: true }) };
  const review = { list: jest.fn().mockResolvedValue({ data: [] }) };
  const management = {
    student: jest.fn().mockResolvedValue({ id: 'student' }),
  };
  const id = '00000000-0000-4000-8000-000000000001';
  const makeUser = (role: string) => ({
    id: 'actor',
    email: 'actor@example.test',
    role,
    tokenVersion: 2,
    isActive: true,
    isDeleted: false,
    branchId: role === 'SUPER_ADMIN' ? null : 'b1',
    branch:
      role === 'SUPER_ADMIN' ? null : { isActive: true, isDeleted: false },
    student: role === 'STUDENT' ? { branchId: 'b1', isDeleted: false } : null,
    teacher:
      role === 'TEACHER'
        ? { branchId: 'b1', isActive: true, isDeleted: false }
        : null,
    accountActivation: null as null | {
      mustChangePassword: boolean;
      expiresAt: Date;
    },
  });
  function token(role: string, version = 2, key = secret) {
    return jwt.sign(
      { sub: 'actor', role, tv: version },
      {
        secret: key,
        issuer: 'academy-api',
        audience: 'academy-admin',
        expiresIn: '5m',
      },
    );
  }
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        StudentSelfController,
        TeacherSelfController,
        ReviewController,
        ManagementController,
      ],
      providers: [
        {
          provide: ConfigService,
          useValue: new ConfigService({ JWT_SECRET: secret }),
        },
        { provide: UsersService, useValue: users },
        { provide: StudentSelfService, useValue: student },
        { provide: TeacherSelfService, useValue: teacher },
        { provide: ObservationsService, useValue: {} },
        { provide: RecordsPdfService, useValue: {} },
        { provide: ReviewService, useValue: review },
        { provide: ManagementService, useValue: management },
        JwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(() => jest.clearAllMocks());
  const paths = [
    '/students/me/dashboard',
    '/teachers/me/dashboard',
    '/registration/requests',
    '/management/students/' + id,
  ];
  it.each([
    ['STUDENT', [200, 403, 403, 403]],
    ['TEACHER', [403, 200, 403, 403]],
    ['ADMIN', [403, 403, 200, 200]],
    ['SUPER_ADMIN', [403, 200, 200, 200]],
  ] as const)(
    'enforces access for %s on the real HTTP routes',
    async (role, statuses) => {
      users.findAuthUserById.mockResolvedValue(makeUser(role));
      for (let i = 0; i < paths.length; i++) {
        await request(app.getHttpServer())
          .get(paths[i])
          .set('Authorization', 'Bearer ' + token(role))
          .expect(statuses[i]);
      }
    },
  );
  it('rejects missing, forged, expired, wrong-role and stale-version access tokens', async () => {
    users.findAuthUserById.mockResolvedValue(makeUser('STUDENT'));
    await request(app.getHttpServer()).get(paths[0]).expect(401);
    const expired = jwt.sign(
      { sub: 'actor', role: 'STUDENT', tv: 2 },
      { issuer: 'academy-api', audience: 'academy-admin', expiresIn: -1 },
    );
    for (const t of [
      token('STUDENT', 2, 'wrong-key'),
      expired,
      token('ADMIN'),
      token('STUDENT', 1),
    ]) {
      await request(app.getHttpServer())
        .get(paths[0])
        .set('Authorization', 'Bearer ' + t)
        .expect(401);
    }
    expect(student.dashboard).not.toHaveBeenCalled();
  });
  it.each(['ADMIN', 'TEACHER', 'STUDENT'])(
    'revokes access for %s when its branch is disabled',
    async (role) => {
      const user = makeUser(role);
      user.branch!.isActive = false;
      users.findAuthUserById.mockResolvedValue(user);
      await request(app.getHttpServer())
        .get(paths[role === 'ADMIN' ? 2 : role === 'TEACHER' ? 1 : 0])
        .set('Authorization', 'Bearer ' + token(role))
        .expect(401);
    },
  );
  it('revokes access for an inactive legacy teacher without an activation record', async () => {
    const user = makeUser('TEACHER');
    user.teacher!.isActive = false;
    users.findAuthUserById.mockResolvedValue(user);
    await request(app.getHttpServer())
      .get(paths[1])
      .set('Authorization', 'Bearer ' + token('TEACHER'))
      .expect(401);
  });
  it('rejects a pending password change and ignores a supplied student ID', async () => {
    const user = makeUser('STUDENT');
    user.accountActivation = {
      mustChangePassword: true,
      expiresAt: new Date(Date.now() + 60000),
    };
    users.findAuthUserById.mockResolvedValue(user);
    await request(app.getHttpServer())
      .get(paths[0])
      .set('Authorization', 'Bearer ' + token('STUDENT'))
      .expect(403);
    user.accountActivation.mustChangePassword = false;
    await request(app.getHttpServer())
      .get(paths[0] + '?studentId=other-student')
      .set('Authorization', 'Bearer ' + token('STUDENT'))
      .expect(200)
      .expect('Cache-Control', 'no-store');
    expect(student.dashboard).toHaveBeenCalledTimes(1);
    expect(student.dashboard).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'actor', branchId: 'b1' }),
    );
  });
});
