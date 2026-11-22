import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class ChangeOwnPasswordDto {
  @ApiProperty({ description: 'Your current password, verified before the change is applied.' })
  @IsString()
  currentPassword!: string;

  @ApiProperty({
    description:
      "New password. All of the caller's existing sessions (including the one making this request) are " +
      'invalidated immediately — sign in again afterward.',
    minLength: 8,
    example: 'Str0ngPass!',
  })
  @IsString()
  @MinLength(8)
  newPassword!: string;
}
