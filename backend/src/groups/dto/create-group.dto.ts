import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateGroupDto {
  @ApiProperty({
    description: 'CourseTerm this group runs under.',
    format: 'uuid',
  })
  @IsUUID()
  courseTermId!: string;

  @ApiProperty({
    description: 'Group name, unique within its term and branch.',
    maxLength: 100,
    example: 'Group A',
  })
  @IsString()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    description: 'Maximum number of students. Must be greater than zero.',
    minimum: 1,
    example: 20,
  })
  @IsInt()
  @Min(1)
  capacity!: number;

  @ApiProperty({
    description:
      'Teachers assigned to this group (at least one required). The specific teacher+subject pairing used ' +
      'for scheduling is chosen later, per Session/Schedule — each listed teacher is registered here for ' +
      "every subject they are currently qualified to teach (TeacherSubject), so any of a group's teachers " +
      'can immediately be picked for a Session or Schedule in one of their subjects.',
    type: [String],
    example: ['teacher-uuid-1', 'teacher-uuid-2'],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  teacherIds!: string[];

  @ApiPropertyOptional({
    description:
      'Branch to open the group in. Required when the caller is SUPER_ADMIN. Ignored when the caller is ' +
      "ADMIN — an ADMIN's own assigned branch is always used instead.",
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({
    description: 'Whether the group is active on creation.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
