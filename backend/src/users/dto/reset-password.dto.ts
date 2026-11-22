import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class ResetPasswordDto {
  @ApiProperty({
    description:
      'New password to set for this account. The caller (SUPER_ADMIN) chooses it directly — there is no ' +
      'email/token reset flow. All of this account\'s existing sessions are invalidated immediately.',
    minLength: 8,
    example: 'Str0ngPass!',
  })
  @IsString()
  @MinLength(8)
  newPassword!: string;
}
