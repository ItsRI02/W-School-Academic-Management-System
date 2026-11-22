import { Module } from '@nestjs/common';

import { TeacherRanksController } from './teacher-ranks.controller';
import { TeacherRanksService } from './teacher-ranks.service';

@Module({
  controllers: [TeacherRanksController],
  providers: [TeacherRanksService],
})
export class TeacherRanksModule {}
