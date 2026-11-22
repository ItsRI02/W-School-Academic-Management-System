import { Module } from '@nestjs/common';

import { ObservationsModule } from '../observations/observations.module';
import { UsersModule } from '../users/users.module';
import { TeacherSelfController } from './teacher-self.controller';
import { TeacherSelfService } from './teacher-self.service';
import { TeachersController } from './teachers.controller';
import { TeachersService } from './teachers.service';

@Module({
  imports: [ObservationsModule, UsersModule],
  // Order matters: TeacherSelfController owns /teachers/me and must register
  // its routes before TeachersController's /teachers/:id.
  controllers: [TeacherSelfController, TeachersController],
  providers: [TeachersService, TeacherSelfService],
  exports: [TeachersService],
})
export class TeachersModule {}
