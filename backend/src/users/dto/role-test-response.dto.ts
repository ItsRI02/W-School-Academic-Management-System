import { ApiProperty } from '@nestjs/swagger';

import { AuthUserResponseDto } from '../../auth/dto/auth-user-response.dto';

export class RoleTestResponseDto {
  @ApiProperty({ example: 'You have admin access' })
  message!: string;

  @ApiProperty({ type: AuthUserResponseDto })
  user!: AuthUserResponseDto;
}
