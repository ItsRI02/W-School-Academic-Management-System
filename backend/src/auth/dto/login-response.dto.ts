import { ApiProperty } from '@nestjs/swagger';

import { PublicUserResponseDto } from './public-user-response.dto';

export class LoginResponseDto {
  @ApiProperty({
    description:
      'Short-lived JSON Web Token (15 minutes). Send it as "Authorization: Bearer <accessToken>" on protected requests. The refresh token is never included in this body — it is only delivered via the httpOnly "rt" cookie.',
    example:
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIzNGJjMDlkYS1mMjQ1LTQzNjYtODI5Zi1hZGZkMTc1N2M4MDQiLCJyb2xlIjoiQURNSU4iLCJ0diI6MH0.signature',
  })
  accessToken!: string;

  @ApiProperty({
    description: 'Public profile of the authenticated user.',
    type: PublicUserResponseDto,
  })
  user!: PublicUserResponseDto;
}
