import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request = require('supertest');
import { RolesGuard } from '../auth/guards/roles.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RegistrationController } from './registration.controller';
import { RegistrationService } from './registration.service';

describe('Registration HTTP routes', () => {
  let app: INestApplication;
  const original = process.env;
  const service = {
    options: jest.fn(),
    submit: jest.fn(),
    verify: jest.fn(),
    resend: jest.fn(),
  };
  beforeAll(async () => {
    process.env = {
      ...original,
      NODE_ENV: 'test',
      EMAIL_PROVIDER: 'none',
      APP_PUBLIC_URL: 'http://localhost:3000',
      REGISTRATION_EMAIL_MODE: 'local-preview',
      TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    };
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
      controllers: [RegistrationController],
      providers: [
        { provide: RegistrationService, useValue: service },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    service.options.mockResolvedValue({
      branches: [],
      subjects: [],
      siteKey: 'public',
    });
    service.submit.mockResolvedValue({ message: 'received' });
    service.verify.mockResolvedValue({ message: 'verified' });
    service.resend.mockResolvedValue({ message: 'received' });
  });
  afterAll(async () => {
    if (app) await app.close();
    process.env = original;
  });
  it('exposes options without credentials and disables caching', async () => {
    await request(app.getHttpServer())
      .get('/registration/options')
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect({ branches: [], subjects: [], siteKey: 'public' });
  });
  it('accepts student JSON without staff authentication', async () => {
    await request(app.getHttpServer())
      .post('/registration/student')
      .send({ email: 'student@example.com' })
      .expect(202);
    expect(service.submit).toHaveBeenCalledWith(
      'STUDENT',
      { email: 'student@example.com' },
      expect.objectContaining({ preview: true }),
    );
  });
  it('accepts teacher multipart and forwards the uploaded buffer', async () => {
    await request(app.getHttpServer())
      .post('/registration/teacher')
      .field('subjectIds', '["s1"]')
      .attach('cv', Buffer.from('%PDF-1.7\n%%EOF\n'), {
        filename: 'cv.pdf',
        contentType: 'application/pdf',
      })
      .expect(202);
    expect(service.submit).toHaveBeenCalledWith(
      'TEACHER',
      expect.objectContaining({ subjectIds: '["s1"]' }),
      expect.any(Object),
      expect.objectContaining({
        originalname: 'cv.pdf',
        buffer: expect.any(Buffer),
      }),
    );
  });
  it('rejects oversized CV before calling the service', async () => {
    await request(app.getHttpServer())
      .post('/registration/teacher')
      .attach('cv', Buffer.alloc(5 * 1024 * 1024 + 1), {
        filename: 'cv.pdf',
        contentType: 'application/pdf',
      })
      .expect(413);
    expect(service.submit).not.toHaveBeenCalled();
  });
  it('supports verification and resend without a login', async () => {
    await request(app.getHttpServer())
      .post('/registration/verify-email')
      .send({ token: 'test' })
      .expect(200);
    await request(app.getHttpServer())
      .post('/registration/resend-verification')
      .send({ email: 'student@example.com', captchaToken: 'test' })
      .expect(202);
    expect(service.verify).toHaveBeenCalledTimes(1);
    expect(service.resend).toHaveBeenCalledTimes(1);
  });
  it('throttles repeated student submissions', async () => {
    for (let i = 0; i < 3; i++)
      await request(app.getHttpServer())
        .post('/registration/student')
        .send({})
        .expect(202);
    await request(app.getHttpServer())
      .post('/registration/student')
      .send({})
      .expect(429);
  });
});
