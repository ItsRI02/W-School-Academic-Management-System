import { ApiProperty } from '@nestjs/swagger';

export class SuccessResponseDto {
  @ApiProperty({
    description: 'Always true when the request completes without throwing.',
    example: true,
  })
  success!: boolean;
}
