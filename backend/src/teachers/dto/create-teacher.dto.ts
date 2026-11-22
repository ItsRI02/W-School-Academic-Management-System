import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateTeacherDto {
  @ApiProperty({
    description: "Teacher's first name.",
    maxLength: 100,
    example: 'Yasmine',
  })
  @IsString()
  @MaxLength(100)
  firstName!: string;

  @ApiProperty({
    description: "Teacher's last name.",
    maxLength: 100,
    example: 'Kaci',
  })
  @IsString()
  @MaxLength(100)
  lastName!: string;

  @ApiPropertyOptional({ description: 'Contact phone number.', maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @ApiPropertyOptional({
    description: 'Contact email address.',
    format: 'email',
  })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    description:
      'Branch to assign the teacher to. Required when the caller is SUPER_ADMIN. Ignored when the caller ' +
      "is ADMIN — an ADMIN's own assigned branch is always used instead.",
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({
    description: 'Whether the teacher is active on creation.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description:
      'Subjects this teacher teaches, independent of any specific group. Drives the ' +
      "teacher-edit checkbox list and the Group form's teacher-scoped subject filter.",
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  subjectIds?: string[];
}
