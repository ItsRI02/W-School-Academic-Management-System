import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class TeacherResponseDto {
  @ApiProperty({ description: 'Teacher unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({
    description: 'Branch this teacher belongs to.',
    format: 'uuid',
  })
  branchId!: string;

  @ApiProperty({ description: "Teacher's first name." })
  firstName!: string;

  @ApiProperty({ description: "Teacher's last name." })
  lastName!: string;

  @ApiPropertyOptional({ description: 'Contact phone number.', nullable: true })
  phone!: string | null;

  @ApiPropertyOptional({
    description: 'Contact email address.',
    nullable: true,
    format: 'email',
  })
  email!: string | null;

  @ApiPropertyOptional({
    description: 'Date of birth.',
    nullable: true,
    format: 'date',
  })
  dateOfBirth?: Date | null;

  @ApiPropertyOptional({ description: 'Home address.', nullable: true })
  address?: string | null;

  @ApiPropertyOptional({ description: 'Teaching experience.', nullable: true })
  teachingExperience?: string | null;

  @ApiProperty({
    description: 'Whether the teacher is currently active.',
    example: true,
  })
  isActive!: boolean;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiPropertyOptional({
    description:
      "Ids of the teacher's registered subjects (TeacherSubject) — the subjects this " +
      'teacher is qualified to teach, independent of any group, with soft-deleted ' +
      'subjects excluded. Distinct from TeachingAssignment (what the teacher actually ' +
      'teaches inside a given group). Returned by GET /teachers (the list endpoint) so ' +
      'the teacher list needs no per-teacher request; the single-teacher endpoints omit ' +
      'it — use GET /teachers/:id/subjects there.',
    type: [String],
    format: 'uuid',
  })
  subjectIds?: string[];

  @ApiPropertyOptional({
    description:
      'Whether this teacher has a login account (User 1—1 Teacher). Returned by GET /teachers ' +
      '(the list endpoint) only; GET /teachers/:id/account has the account details.',
    example: false,
  })
  hasAccount?: boolean;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
