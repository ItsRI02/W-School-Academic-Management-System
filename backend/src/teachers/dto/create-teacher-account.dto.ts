import { ApiProperty, PickType } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

import { UpdateTeacherAccountDto } from './update-teacher-account.dto';

/**
 * Body of POST /teachers/:id/account — the create-only counterpart of
 * UpdateTeacherAccountDto. Email and password are mandatory here; role, rank and
 * score keep the exact rules of the update DTO.
 */
export class CreateTeacherAccountDto extends PickType(UpdateTeacherAccountDto, [
  'role',
  'rankId',
  'score',
] as const) {
  @ApiProperty({
    description: 'Login email, unique across every account.',
    format: 'email',
  })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    description:
      'Initial password, chosen by SUPER_ADMIN. Stored only as a bcrypt hash and never returned.',
    minLength: 8,
    example: 'Str0ngPass!',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password!: string;
}
