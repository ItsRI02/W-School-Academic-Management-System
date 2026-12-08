import { Module } from '@nestjs/common';

import { StudentsController } from './students.controller';
import { StudentsService } from './students.service';

import { StudentSelfController } from './student-self.controller';
import { StudentSelfService } from './student-self.service';

@Module({
  controllers: [StudentSelfController, StudentsController],
  providers: [StudentsService, StudentSelfService],
  exports: [StudentsService],
})
export class StudentsModule {}
