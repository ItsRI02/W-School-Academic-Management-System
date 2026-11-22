import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ServeStaticModule } from '@nestjs/serve-static';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { join } from 'path';

import { StudentsModule } from './students/students.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { BranchesModule } from './branches/branches.module';
import { TeachersModule } from './teachers/teachers.module';
import { SubjectsModule } from './subjects/subjects.module';
import { CoursesModule } from './courses/courses.module';
import { GroupsModule } from './groups/groups.module';
import { EnrollmentsModule } from './enrollments/enrollments.module';
import { RoomsModule } from './rooms/rooms.module';
import { SchedulesModule } from './schedules/schedules.module';
import { CourseSessionsModule } from './course-sessions/course-sessions.module';
import { AttendanceModule } from './attendance/attendance.module';
import { GuardiansModule } from './guardians/guardians.module';
import { TeachingAssignmentsModule } from './teaching-assignments/teaching-assignments.module';
import { ObservationsModule } from './observations/observations.module';
import { TeacherRanksModule } from './teacher-ranks/teacher-ranks.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RolesGuard } from './auth/guards/roles.guard';

import { PdfModule } from './pdf/pdf.module';
import { WeeklyReportsModule } from './weekly-reports/weekly-reports.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),

    // يقدّم ملفات الواجهة من backend/public على نفس الدومين.
    // exclude ضرورية وإلا ابتلع الـ wildcard مسارات الـ API وأرجع HTML بدل JSON.
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', 'public'),
      exclude: [
        '/api',
        '/api/{*splat}',
        '/auth/{*splat}',
        '/users/{*splat}',
        '/branches/{*splat}',
        '/students/{*splat}',
        '/teachers/{*splat}',
        '/subjects/{*splat}',
        '/courses/{*splat}',
        '/groups/{*splat}',
        '/enrollments/{*splat}',
        '/rooms/{*splat}',
        '/schedules/{*splat}',
        '/course-sessions/{*splat}',
        '/attendance/{*splat}',
        '/guardians/{*splat}',
        '/teaching-assignments/{*splat}',
        '/observations/{*splat}',
        '/teacher-ranks/{*splat}',
        '/weekly-reports/{*splat}',
      ],
    }),

    // الحد الافتراضي لكل المسارات؛ @Throttle يشدّده على login/refresh
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    PrismaModule,
    AuthModule,
    UsersModule,
    BranchesModule,
    StudentsModule,
    TeachersModule,
    SubjectsModule,
    CoursesModule,
    GroupsModule,
    EnrollmentsModule,
    RoomsModule,
    SchedulesModule,
    CourseSessionsModule,
    AttendanceModule,
    GuardiansModule,
    TeachingAssignmentsModule,
    ObservationsModule,
    TeacherRanksModule,
    WeeklyReportsModule,
    PdfModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // مغلق افتراضياً: كل مسار محمي إلا ما عُلّم بـ @Public()
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
