import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser = require('cookie-parser');
import type { Request, Response, NextFunction } from 'express';

import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Direct local requests must not trust a spoofed X-Forwarded-For header.
  // When deployed behind a controlled reverse proxy, set the verified hop count.
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? '0');
  if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 10)
    throw new Error('Invalid TRUST_PROXY_HOPS');
  app
    .getHttpAdapter()
    .getInstance()
    .set('trust proxy', proxyHops || false);

  const server = app.getHttpAdapter().getInstance();
  server.disable('x-powered-by');
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (
      req.headers.authorization ||
      /^\/(auth|registration|management)(?:\/|$)/.test(req.path)
    ) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  // Allow a frontend from another origin to send and receive the httpOnly rt cookie.
  // The default covers VS Code Live Server; adjust FRONTEND_ORIGIN if needed.
  const frontendOrigins = (
    process.env.FRONTEND_ORIGIN || 'http://127.0.0.1:5500,http://localhost:5500'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: frontendOrigins,
    credentials: true,
  });

  // Without this, req.cookies is undefined and refresh/logout fail.
  app.use(cookieParser());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // Remove fields not declared in the DTO.
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const config = new DocumentBuilder()
    .setTitle('W School API')
    .setDescription(
      'API documentation for W School — a multi-branch school-management backend. ' +
        'Every endpoint requires a Bearer access token unless explicitly marked "Public" in its ' +
        'description; POST /auth/login is the entry point for obtaining one. Staff roles: ' +
        'SUPER_ADMIN (manages every branch) and ADMIN (scoped to a single assigned branch). Teacher ' +
        'accounts carry TEACHER, or one of the monitoring roles PEDAGOGIES, ROBOTICS_MANAGER, ' +
        'CODING_MANAGER, LANGUAGES_MANAGER. STUDENT accounts may access only their own academic data. ' +
        'The default rate limit is 100 requests/minute per client, tightened further on the ' +
        'login and refresh endpoints.',
    )
    .setVersion('3.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'Short-lived (15 minute) JWT access token returned by POST /auth/login or POST /auth/refresh. ' +
          'Send as "Authorization: Bearer <accessToken>".',
      },
      'access-token',
    )
    .addCookieAuth(
      'rt',
      {
        type: 'apiKey',
        in: 'cookie',
        name: 'rt',
        description:
          'HttpOnly refresh-token cookie set by POST /auth/login, scoped to path /auth. Not readable from ' +
          'JavaScript. Required by POST /auth/refresh and read (optionally) by POST /auth/logout.',
      },
      'refresh-token',
    )
    .addTag(
      'Auth',
      'Login, access-token refresh, and session/logout endpoints.',
    )
    .addTag('Users', 'Authenticated-identity and role-check endpoints.')
    .addTag(
      'Branches',
      "Branch management — SUPER_ADMIN only for writes; scoped by the caller's role for reads.",
    )
    .addTag(
      'Students',
      'Student registration, lookup, update, and soft-deletion, scoped by branch.',
    )
    .addTag(
      'Teachers',
      'Teacher management, scoped by branch, plus course-roster assignment.',
    )
    .addTag(
      'Teacher Platform',
      "The authenticated teacher's own profile, groups, timetable, dashboard and observations.",
    )
    .addTag(
      'Observations',
      "Pedagogical monitoring of teachers' session observations — manager roles and SUPER_ADMIN.",
    )
    .addTag('Teacher Ranks', 'Rank catalog for teachers — SUPER_ADMIN only.')
    .addTag('Subjects', 'Reusable subject catalog, shared across courses.')
    .addTag(
      'Courses',
      'Global course catalog, plus its terms, subjects, teachers, and branch availability.',
    )
    .addTag(
      'Groups',
      'Branch-scoped student cohorts opened under a course term.',
    )
    .addTag(
      'Enrollments',
      'Student-to-group enrollment, with one active enrollment per student per course.',
    )
    .addTag('Rooms', 'Branch-scoped physical rooms.')
    .addTag(
      'Schedules',
      'Recurring weekly timetable slots, with room/teacher/group conflict prevention.',
    )
    .addTag(
      'Course Sessions',
      'Actual dated class occurrences, distinct from the recurring Schedule.',
    )
    .addTag(
      'Attendance',
      'Daily barcode check-in and per-session attendance history/correction.',
    )
    .addTag(
      'Guardians',
      'Guardian records and their many-to-many links to students.',
    )
    .addTag(
      'Teaching Assignments',
      'Teacher + subject + group assignments, required before creating Schedules or Course Sessions.',
    )
    .addTag('Registration', 'Public signup, CAPTCHA and email verification.')
    .addTag(
      'Registration review',
      'Branch-scoped approval and account activation.',
    )
    .addTag(
      'Student self-service',
      'Student self-service: own profile, courses, groups, teachers, schedule, attendance and card.',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);

  SwaggerModule.setup('api', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
    },
  });

  await app.listen(process.env.PORT ?? 3000, process.env.HOST || '0.0.0.0');
}

bootstrap();
