# System architecture and database

## Architecture

```mermaid
flowchart LR
    A[Public signup and login] --> B[NestJS REST API]
    C[Admin / Super Admin] --> B
    D[Teacher platform] --> B
    E[Student platform] --> B
    B --> F[Validation / JWT / roles / activation guard]
    F --> G[Academic and registration services]
    G --> H[Prisma ORM]
    H --> I[(PostgreSQL)]
    G --> J[Private CV storage]
    G --> K[PDF and barcode generation]
    G --> L[Cloudflare Siteverify]
    G --> M[Gmail OAuth transport]
    M --> N[Google Gmail API]
    O[Weekly report job and notification outbox] --> G
    A -. challenge .-> P[Cloudflare Turnstile widget]
    P -. token .-> A
```

Static HTML/CSS/JavaScript is served by NestJS on the same origin; the browser talks to REST routes. PostgreSQL stores academic records, account hashes, enrollment relationships and review state. CV files live outside the static directory. The student endpoints derive the student identity from the authenticated user, not a caller-supplied student ID. The registration API checks Turnstile server-side; the Gmail transport uses a send-only scope plus identity scopes. Local preview mode never sends real mail.

## Registration sequence

```mermaid
sequenceDiagram
    participant Applicant
    participant API as Registration API
    participant CF as Turnstile Siteverify
    participant DB as PostgreSQL
    participant Mail as Gmail transport
    participant Staff as Admin / Super Admin
    Applicant->>API: Submit form + CAPTCHA token
    API->>CF: Verify token, hostname, action
    CF-->>API: Validation result
    API->>DB: Save application + hashed verification token
    API->>Mail: Send verification email
    Applicant->>API: Confirm token
    API->>DB: Mark PENDING; consume token
    API->>Mail: Send confirmation
    Staff->>API: Review verified request
    alt Approved
        API->>DB: Transaction: create user/profile and link approved request
        API->>Mail: Send temporary password
        API->>DB: Record delivery status
        Applicant->>API: Login and mandatory password change
        Staff->>API: Assign student course/group
    else Denied
        API->>DB: Record denial and reviewer
        API->>Mail: Send decision
    end
```

## Logical entity relationship diagram

Generated from the current `prisma/schema.prisma`. All models are shown; relationships come from explicit foreign keys. This is a relationship overview, not a complete column listing. `schema.prisma` and the 14 SQL migrations are the source of truth for constraints, soft deletion, indexes and historical data. `RegistrationRequest.approvedUserId`, `Student.userId`, `Teacher.userId` and `AccountActivation.userId` are unique relationships.

```mermaid
erDiagram
    Branch o|--o{ User : "branch"
    User ||--o{ RefreshToken : "user"
    User o|--o| Student : "user"
    Branch ||--o{ Student : "branch"
    Student ||--o{ StudentGuardian : "student"
    Guardian ||--o{ StudentGuardian : "guardian"
    Course ||--o{ CourseSubject : "course"
    Subject ||--o{ CourseSubject : "subject"
    Course ||--o{ CourseTeacher : "course"
    Teacher ||--o{ CourseTeacher : "teacher"
    Teacher ||--o{ TeacherSubject : "teacher"
    Subject ||--o{ TeacherSubject : "subject"
    Course ||--o{ CourseTerm : "course"
    Branch ||--o{ Group : "branch"
    CourseTerm ||--o{ Group : "courseTerm"
    Student ||--o{ Enrollment : "student"
    Course ||--o{ Enrollment : "course"
    CourseTerm ||--o{ Enrollment : "courseTerm"
    Group ||--o{ Enrollment : "group"
    Branch ||--o{ Teacher : "branch"
    User o|--o| Teacher : "user"
    TeacherRank o|--o{ Teacher : "rank"
    Teacher ||--o{ TeachingAssignment : "teacher"
    Subject ||--o{ TeachingAssignment : "subject"
    Group ||--o{ TeachingAssignment : "group"
    Branch ||--o{ Room : "branch"
    Group ||--o{ Schedule : "group"
    TeachingAssignment ||--o{ Schedule : "teachingAssignment"
    Room ||--o{ Schedule : "room"
    Group ||--o{ CourseSession : "group"
    TeachingAssignment ||--o{ CourseSession : "teachingAssignment"
    Room ||--o{ CourseSession : "room"
    Student ||--o{ Attendance : "student"
    Enrollment ||--o{ Attendance : "enrollment"
    CourseSession ||--o{ Attendance : "courseSession"
    User o|--o{ Attendance : "cancelledBy"
    Teacher ||--o{ Observation : "teacher"
    Group ||--o{ Observation : "group"
    CourseSession o|--o{ Observation : "courseSession"
    Teacher ||--o{ WeeklyReport : "teacher"
    Group ||--o{ WeeklyReport : "group"
    Subject ||--o{ WeeklyReport : "subject"
    User o|--o{ WeeklyReport : "reviewedBy"
    WeeklyReport ||--o{ WeeklyReportEvent : "report"
    User o|--o{ WeeklyReportEvent : "actor"
    User o|--o{ Notification : "recipient"
    WeeklyReport o|--o{ Notification : "report"
    Branch ||--o{ RegistrationRequest : "branch"
    User o|--o{ RegistrationRequest : "reviewedBy"
    User o|--o| RegistrationRequest : "approvedUser"
    RegistrationRequest ||--o{ RegistrationRequestSubject : "request"
    Subject ||--o{ RegistrationRequestSubject : "subject"
    User ||--o| AccountActivation : "user"
```

## Model index

| Domain | Models |
|---|---|
| Identity | User, RefreshToken, AccountActivation |
| Admissions | RegistrationRequest, RegistrationRequestSubject |
| People | Student, Guardian, StudentGuardian, Teacher, TeacherRank |
| Academic organization | Branch, Course, Subject, CourseSubject, CourseTeacher, TeacherSubject, CourseTerm, Group, Enrollment |
| Delivery | Room, TeachingAssignment, Schedule, CourseSession, Attendance |
| Monitoring | Observation, WeeklyReport, WeeklyReportEvent, Notification |

**Model count:** 28. **Explicit FK relationships:** 53. Legacy columns and enums remain to preserve existing data. The optional profile links allow old records without login accounts.
