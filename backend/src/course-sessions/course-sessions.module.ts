import { Module } from '@nestjs/common';

import { CourseSessionsController } from './course-sessions.controller';
import { CourseSessionsService } from './course-sessions.service';
import { TeachingAssignmentsModule } from '../teaching-assignments/teaching-assignments.module';

@Module({
  // Session creation resolves its teacher+subject+group assignment inside the same
  // transaction as the session insert, so it needs TeachingAssignmentsService.
  imports: [TeachingAssignmentsModule],
  controllers: [CourseSessionsController],
  providers: [CourseSessionsService],
  exports: [CourseSessionsService],
})
export class CourseSessionsModule {}
