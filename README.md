# W School — Academic Management System

<p align="center"><img src="backend/public/assets/imges/school_logo.png" alt="W School logo" width="300"></p>

**Version 3.0.0 · Academic self-service platform · Warsaw, Poland**

W School is a multi-branch academic management application for students, teachers, administrators and Super Admins. It combines admissions, academic scheduling, attendance, teaching progress and secure self-service in one web application.

## Features

| Platform | Capabilities |
|---|---|
| Public registration | Student and teacher applications, age-based guardian requirements, Turnstile, email verification, private CV upload |
| Super Admin | All-branch management, registration review, staff accounts, catalog, teacher evaluation and report monitoring |
| Admin | Branch-scoped applications, student/teacher profiles, enrollment, group/room/schedule and attendance management |
| Teacher | Assigned groups, schedule, observations, weekly reports; scoped manager roles |
| Student | Own profile, courses, teachers, groups, timetable, attendance and printable barcode card |

Approval creates an account transactionally and emails a random temporary password. Credentials expire after 24 hours and must be changed on first login. Administrators assign students to groups after approval. Existing student accounts can be activated without duplicating their academic records.

## Technology

- **Frontend:** HTML5, CSS3 and vanilla JavaScript; responsive, English interface, navy/indigo/cloud-white branding.
- **Backend:** Node.js 22, NestJS 11, TypeScript, REST and OpenAPI/Swagger.
- **Data:** PostgreSQL 18, Prisma 6.19.3; 28 models, 14 migrations; Warsaw local time via `Europe/Warsaw`.
- **Security and integrations:** JWT, bcrypt, refresh-token rotation, role and branch guards, Cloudflare Turnstile, Gmail API OAuth 2.0, private PDF CV storage.
- **Testing:** Jest and Supertest; optional Poppler PDF text extraction.

## Architecture

```mermaid
flowchart LR
  P[Public registration] --> API[NestJS API]
  A[Admin platforms] --> API
  T[Teacher platform] --> API
  S[Student platform] --> API
  API --> G[Authentication and authorization]
  G --> ORM[Prisma]
  ORM --> DB[(PostgreSQL)]
  API --> CV[Private CV storage]
  API --> C[Cloudflare Siteverify]
  API --> M[Gmail API]
```

[Full architecture, registration sequence and ERD](backend/docs/architecture.md).

## Run locally

Requirements: Node.js 22, npm, Git, Docker Desktop or local PostgreSQL, and Internet access for CAPTCHA/Gmail. Install Poppler to run PDF extraction tests. From a freshly cloned repository:

```powershell
cd backend
Copy-Item .env.example .env
```

Configure `DATABASE_URL`, a strong random `JWT_SECRET`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, and `ACADEMY_TIMEZONE=Europe/Warsaw`. The supplied Docker Compose is a **development-only** PostgreSQL service, with database `academy` and user `academy`; replace its example credentials for a new environment. Existing installations must keep their actual database settings. Start Compose only if you don't already have a compatible local DB/container; avoid creating a second container with the same name or port.

```powershell
docker compose up -d
npm ci
npx prisma migrate deploy
npx prisma generate
# Fresh database only: create the first Super Admin
npm run db:seed
npm run start:dev
```

Open <http://localhost:3000>. API documentation: <http://localhost:3000/api>. Health route: `/health`. For existing installations, back up before migrating; do not run seed unless intended, and never reset the database.

### Registration services

Read [Live CAPTCHA and automatic Gmail](backend/docs/live-services.md). Configure your own Turnstile widget and Gmail OAuth credentials for real delivery. Local preview/dummy keys are development only; no provider credentials are included.

### Testing

```powershell
npm run build
$env:REQUIRE_PDF_TEXT_TESTS = "1"
npm run test:unit -- --runInBand
```

Use a disposable isolated `academy_test` database for the optional integration and E2E suites. See the [release checklist](backend/docs/release-checklist.md). Production integration and deployment are separate gates, not established by unit tests.

## Documentation

- [Architecture and ERD](backend/docs/architecture.md)
- [User guide](backend/docs/user-guide.md)
- [Live CAPTCHA and Gmail setup](backend/docs/live-services.md)
- [Weekly report email setup](backend/docs/email-setup.md)
- [Release checklist](backend/docs/release-checklist.md)
- [Changelog](CHANGELOG.md)

## Version history

V1 — academic management; V2 — teacher portal and progress reporting; V3 — admission workflow, student portal, account activation and security improvements.

## Project and source attribution

Developed as a Software Engineering project for Vistula University. The project is adapted from an earlier academy management system (Daradjat Academy) and extended for W School. Original contributions and intellectual-property rights remain with their respective owners; confirm permission and attribution before public redistribution. No open-source license is asserted here. No real applicant data, private credentials, CVs or email previews are part of the release.
