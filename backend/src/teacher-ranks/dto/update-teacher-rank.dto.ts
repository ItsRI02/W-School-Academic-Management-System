import { PartialType } from '@nestjs/swagger';

import { CreateTeacherRankDto } from './create-teacher-rank.dto';

export class UpdateTeacherRankDto extends PartialType(CreateTeacherRankDto) {}
