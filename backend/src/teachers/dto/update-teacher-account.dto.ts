import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

import { UserRole } from '../../../generated/prisma/client';
import { TEACHER_ROLES } from '../../auth/roles.constants';

export class UpdateTeacherAccountDto {
  @ApiPropertyOptional({
    description:
      'Login email, unique across every account. Required (with password) the first time, when the ' +
      'teacher has no account yet.',
    format: 'email',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({
    description:
      'New password, chosen by SUPER_ADMIN. Stored only as a bcrypt hash and never returned. Changing it ' +
      "invalidates every existing session of the teacher's account.",
    minLength: 8,
    example: 'Str0ngPass!',
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password?: string;

  @ApiPropertyOptional({
    description:
      'Teacher role. TEACHER is a plain teacher; the other four also grant pedagogical monitoring. ' +
      'ADMIN and SUPER_ADMIN cannot be assigned here. Defaults to TEACHER when the account is created.',
    enum: TEACHER_ROLES,
  })
  @IsOptional()
  @IsIn(TEACHER_ROLES)
  role?: UserRole;

  @ApiPropertyOptional({
    description: 'Rank from GET /teacher-ranks. Send null to clear it.',
    format: 'uuid',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  rankId?: string | null;

  @ApiPropertyOptional({
    description:
      'Teacher score, a whole number. Send null to clear it. The allowed range is a configurable ' +
      'business rule (TEACHER_SCORE_MIN / TEACHER_SCORE_MAX, default 0–100) checked by the service; ' +
      'GET /teachers/:id/account returns the current range as scoreRange.',
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  score?: number | null;
}
