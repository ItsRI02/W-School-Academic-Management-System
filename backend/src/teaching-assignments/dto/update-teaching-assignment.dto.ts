import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class UpdateTeachingAssignmentDto {
  @ApiPropertyOptional({
    description: 'New teacher for this assignment. Must belong to the same branch as the group and be active.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  teacherId?: string;

  @ApiPropertyOptional({
    description: 'New subject for this assignment. Must be active.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  subjectId?: string;

  // لا groupId هنا عن قصد — المجموعة ثابتة بعد الإنشاء (نفس مبدأ Schedule
  // مع teachingAssignmentId: يُحذف ويُعاد إنشاؤه بدل تغيير المرساة).
}
